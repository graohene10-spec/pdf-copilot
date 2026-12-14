use std::{io, path::Path};

#[cfg(windows)]
pub use windows::{cleanup, set, status};

#[cfg(not(windows))]
pub fn status(_: &Path) -> io::Result<bool> { Ok(false) }

#[cfg(not(windows))]
pub fn set(_: &Path, _: bool) -> io::Result<()> { Err(io::ErrorKind::Unsupported.into()) }

#[cfg(windows)]
mod windows {
    use super::*;
    use winreg::{enums::*, types::{FromRegValue, ToRegValue}, RegKey, RegValue};

    const KEYS: [&str; 2] = [
        r"Software\Google\Chrome\NativeMessagingHosts\com.phydog.reading.pdf",
        r"Software\Microsoft\Edge\NativeMessagingHosts\com.phydog.reading.pdf",
    ];
    const VIEWS: [u32; 2] = [KEY_WOW64_32KEY, KEY_WOW64_64KEY];
    const MANIFEST: &str = r"native-host\com.phydog.reading.pdf.json";

    trait Registry {
        fn read(&self, key: &str, view: u32) -> io::Result<Option<RegValue<'static>>>;
        fn write(&mut self, key: &str, view: u32, value: Option<&RegValue>) -> io::Result<()>;
        fn delete_default(&mut self, key: &str, view: u32, expected: &RegValue) -> io::Result<()>;
    }

    impl Registry for RegKey {
        fn delete_default(&mut self, key: &str, view: u32, expected: &RegValue) -> io::Result<()> {
            let entry = self.open_subkey_with_flags(key, KEY_QUERY_VALUE | KEY_SET_VALUE | view)?;
            if &entry.get_raw_value("")? == expected {
                entry.delete_value("")?;
            }
            Ok(())
        }

        fn read(&self, key: &str, view: u32) -> io::Result<Option<RegValue<'static>>> {
            match self.open_subkey_with_flags(key, KEY_QUERY_VALUE | view)
                .and_then(|entry| entry.get_raw_value(""))
            {
                Ok(value) => Ok(Some(value)),
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
                Err(e) => Err(e),
            }
        }

        fn write(&mut self, key: &str, view: u32, value: Option<&RegValue>) -> io::Result<()> {
            let Some(value) = value else {
                let entry = self.open_subkey_with_flags(key, KEY_QUERY_VALUE | KEY_SET_VALUE | view)?;
                let info = entry.query_info()?;
                if info.values == 1 && info.sub_keys == 0 {
                    return self.delete_subkey_with_flags(key, view);
                }
                return entry.delete_value("");
            };
            let (entry, disposition) = self.create_subkey_with_flags(key, KEY_SET_VALUE | view)?;
            let result = entry.set_raw_value("", value);
            if result.is_err() && disposition == REG_CREATED_NEW_KEY {
                self.delete_subkey_with_flags(key, view)?;
            }
            result
        }
    }

    fn current(reg: &impl Registry, key: &str) -> io::Result<(u32, Option<RegValue<'static>>)> {
        for view in VIEWS {
            if let Some(value) = reg.read(key, view)? {
                return Ok((view, Some(value)));
            }
        }
        Ok((VIEWS[0], None))
    }

    fn registered(reg: &impl Registry, owner: &RegValue) -> io::Result<bool> {
        for key in KEYS {
            if current(reg, key)?.1.as_ref() != Some(owner) { return Ok(false); }
        }
        Ok(true)
    }

    fn change(reg: &mut impl Registry, owner: &RegValue, enabled: bool) -> io::Result<()> {
        let mut changed = Vec::new();
        let next = enabled.then_some(owner);
        let result = (|| {
            for key in KEYS {
                if enabled {
                    let (view, old) = current(reg, key)?;
                    if old.as_ref() != next {
                        reg.write(key, view, next)?;
                        changed.push((key, view, old));
                    }
                } else {
                    for view in VIEWS {
                        let old = reg.read(key, view)?;
                        if old.as_ref() == Some(owner) {
                            reg.write(key, view, None)?;
                            changed.push((key, view, old));
                        }
                    }
                }
            }
            Ok(())
        })();
        if result.is_err() {
            for (key, view, old) in changed.into_iter().rev() {
                if reg.read(key, view)?.as_ref() == next {
                    reg.write(key, view, old.as_ref())?;
                }
            }
        }
        result
    }

    fn manifest_path(root: &Path) -> String {
        crate::files::plain_path(&root.join(MANIFEST))
    }

    fn remove_stale(reg: &mut impl Registry, owner: &str) {
        for key in KEYS {
            for view in VIEWS {
                let Ok(Some(value)) = reg.read(key, view) else { continue };
                if value.vtype != REG_SZ { continue; }
                let Ok(path) = String::from_reg_value(&value) else { continue };
                let path = Path::new(&path);
                if path.is_absolute() && !crate::files::plain_path(path).eq_ignore_ascii_case(owner)
                    && matches!(path.try_exists(), Ok(false))
                {
                    let _ = reg.delete_default(key, view, &value);
                }
            }
        }
    }

    pub fn cleanup(root: &Path) {
        remove_stale(&mut RegKey::predef(HKEY_CURRENT_USER), &manifest_path(root));
    }

    pub fn status(root: &Path) -> io::Result<bool> {
        registered(&RegKey::predef(HKEY_CURRENT_USER), &manifest_path(root).to_reg_value())
    }

    fn validate(root: &Path) -> io::Result<()> {
        let bundled: serde_json::Value = serde_json::from_slice(&std::fs::read(root.join(MANIFEST))?)?;
        let expected: serde_json::Value = serde_json::from_str(include_str!(
            "../../../native-host/browser/com.phydog.reading.pdf.json"
        ))?;
        if !root.is_absolute() || bundled != expected
            || !root.join("native-host/KaizhiPdfHost.exe").is_file()
            || !root.join("browser-extension/manifest.json").is_file()
        {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(())
    }

    pub fn set(root: &Path, enabled: bool) -> io::Result<()> {
        if enabled { validate(root)?; }
        change(&mut RegKey::predef(HKEY_CURRENT_USER), &manifest_path(root).to_reg_value(), enabled)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::collections::HashMap;

        #[derive(Default)]
        struct Memory {
            values: HashMap<(String, u32), RegValue<'static>>,
            deny_edge: bool,
        }

        fn copy_value(value: &RegValue) -> RegValue<'static> {
            RegValue { bytes: value.bytes.to_vec().into(), vtype: value.vtype.clone() }
        }

        impl Registry for Memory {
            fn delete_default(&mut self, key: &str, view: u32, expected: &RegValue) -> io::Result<()> {
                if self.read(key, view)?.as_ref() == Some(expected) {
                    self.write(key, view, None)?;
                }
                Ok(())
            }

            fn read(&self, key: &str, view: u32) -> io::Result<Option<RegValue<'static>>> {
                Ok(self.values.get(&(key.into(), view)).map(copy_value))
            }

            fn write(&mut self, key: &str, view: u32, value: Option<&RegValue>) -> io::Result<()> {
                if self.deny_edge && key == KEYS[1] { return Err(io::ErrorKind::PermissionDenied.into()); }
                let address = (key.into(), view);
                if let Some(value) = value { self.values.insert(address, copy_value(value)); }
                else { self.values.remove(&address); }
                Ok(())
            }
        }

        #[test]
        fn startup_only_removes_missing_foreign_manifests_in_both_browsers() {
            let mut reg = Memory::default();
            let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
            let owner = manifest_path(&root);
            let old = manifest_path(&root.join("old"));
            let file = std::env::current_exe().unwrap().into_os_string();
            let missing = old.to_reg_value();
            let existing = file.to_reg_value();
            reg.write(KEYS[0], VIEWS[0], Some(&owner.to_reg_value())).unwrap();
            reg.write(KEYS[0], VIEWS[1], Some(&missing)).unwrap();
            reg.write(KEYS[1], VIEWS[0], Some(&missing)).unwrap();
            reg.write(KEYS[1], VIEWS[1], Some(&existing)).unwrap();
            reg.write("other", VIEWS[0], Some(&missing)).unwrap();

            remove_stale(&mut reg, &owner);
            assert_eq!(reg.values.len(), 3);
            assert_eq!(reg.read(KEYS[0], VIEWS[0]).unwrap(), Some(owner.to_reg_value()));
            assert_eq!(reg.read(KEYS[1], VIEWS[1]).unwrap(), Some(existing));
            assert_eq!(reg.read("other", VIEWS[0]).unwrap(), Some(missing));
        }

        #[test]
        fn registry_path_matches_uninstaller_and_missing_resources_block_enable() {
            let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
            std::fs::create_dir_all(root.join("native-host")).unwrap();
            std::fs::create_dir(root.join("browser-extension")).unwrap();
            assert_eq!(manifest_path(Path::new(r"\\?\C:\Apps\开智")),
                r"C:\Apps\开智\native-host\com.phydog.reading.pdf.json");
            std::fs::write(root.join(MANIFEST), include_bytes!("../../../native-host/browser/com.phydog.reading.pdf.json")).unwrap();
            std::fs::write(root.join("browser-extension/manifest.json"), b"{}").unwrap();
            assert!(validate(&root).is_err());
            std::fs::write(root.join("native-host/KaizhiPdfHost.exe"), b"host").unwrap();
            validate(&root).unwrap();
            std::fs::write(root.join(MANIFEST), b"{}").unwrap();
            assert!(validate(&root).is_err());
            std::fs::remove_dir_all(root).unwrap();
        }

        #[test]
        fn last_copy_wins_and_only_removes_its_own_keys() {
            let mut reg = Memory::default();
            let first = "安装版".to_reg_value();
            let other = "免安装版".to_reg_value();
            assert!(!registered(&reg, &first).unwrap());
            change(&mut reg, &first, true).unwrap();
            change(&mut reg, &other, true).unwrap();
            change(&mut reg, &first, false).unwrap();
            assert!(registered(&reg, &other).unwrap());
            reg.write(KEYS[0], KEY_WOW64_64KEY, Some(&first)).unwrap();
            assert!(registered(&reg, &other).unwrap());
            change(&mut reg, &other, false).unwrap();
            assert!(!registered(&reg, &first).unwrap());
            assert!(current(&reg, KEYS[0]).unwrap().1 == Some(first));
            assert_eq!(reg.values.len(), 1);
        }

        #[test]
        fn edge_failure_restores_chrome_on_enable_takeover_and_disable() {
            let mut reg = Memory { deny_edge: true, ..Memory::default() };
            let first = "旧目录".to_reg_value();
            let other = "新目录".to_reg_value();
            assert!(change(&mut reg, &first, true).is_err());
            assert!(reg.values.is_empty());
            reg.deny_edge = false;
            change(&mut reg, &first, true).unwrap();
            reg.deny_edge = true;
            assert!(change(&mut reg, &other, true).is_err());
            assert!(registered(&reg, &first).unwrap());
            assert!(change(&mut reg, &first, false).is_err());
            assert!(registered(&reg, &first).unwrap());
        }
    }
}
