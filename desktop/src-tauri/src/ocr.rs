use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use windows::{
    core::{Error, Result as WinResult, HSTRING},
    Globalization::Language,
    Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
    Media::Ocr::OcrEngine,
    Storage::Streams::DataWriter,
    Win32::Foundation::E_INVALIDARG,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Languages {
    languages: Vec<String>,
    max_image_dimension: u32,
}

#[derive(Serialize)]
pub struct Page {
    w: u32,
    h: u32,
    angle: Option<f64>,
    lines: Vec<Line>,
}

#[derive(Serialize)]
struct Line {
    text: String,
    words: Vec<(String, f32, f32, f32, f32)>,
}

async fn background<T: Send + 'static>(
    task: impl FnOnce() -> WinResult<T> + Send + 'static,
) -> Result<T, String> {
    // windows-core 按需初始化 MTA，并跨调用缓存 WinRT 工厂，不能逐任务卸载。
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

fn languages() -> WinResult<Languages> {
    let mut languages = Vec::new();
    for language in OcrEngine::AvailableRecognizerLanguages()? {
        languages.push(language.LanguageTag()?.to_string());
    }
    Ok(Languages {
        languages,
        max_image_dimension: OcrEngine::MaxImageDimension()?,
    })
}

#[tauri::command]
pub async fn ocr_languages(caller: tauri::Webview) -> Result<Languages, String> {
    crate::main_window(&caller)?;
    background(languages).await
}

fn recognize(language: &str, w: u32, h: u32, gray: &[u8]) -> WinResult<Page> {
    let max = OcrEngine::MaxImageDimension()?;
    if w == 0 || h == 0 || w > max || h > max || gray.len() != w as usize * h as usize {
        return Err(Error::new(E_INVALIDARG, "Invalid Gray8 image dimensions"));
    }
    let language = Language::CreateLanguage(&HSTRING::from(language))?;
    let engine = OcrEngine::TryCreateFromLanguage(&language)?;
    let writer = DataWriter::new()?;
    writer.WriteBytes(gray)?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
        &writer.DetachBuffer()?,
        BitmapPixelFormat::Gray8,
        w as i32,
        h as i32,
    )?;
    let result = engine.RecognizeAsync(&bitmap)?.join()?;
    let angle = match result.TextAngle() {
        Ok(angle) => Some(angle.Value()?),
        Err(e) if e == Error::empty() => None,
        Err(e) => return Err(e),
    };
    let mut lines = Vec::new();
    for line in result.Lines()? {
        let mut words = Vec::new();
        for word in line.Words()? {
            let r = word.BoundingRect()?;
            words.push((word.Text()?.to_string(), r.X, r.Y, r.Width, r.Height));
        }
        lines.push(Line {
            text: line.Text()?.to_string(),
            words,
        });
    }
    Ok(Page { w, h, angle, lines })
}

#[tauri::command]
pub async fn ocr_recognize(caller: tauri::Webview, request: Request<'_>) -> Result<Page, String> {
    crate::main_window(&caller)?;
    let InvokeBody::Raw(gray) = request.body() else {
        return Err("Expected Gray8 pixels".into());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| format!("Invalid {name}"))
    };
    let language = header("x-ocr-language")?.to_owned();
    let w = header("x-ocr-width")?.parse().map_err(|_| "Invalid width")?;
    let h = header("x-ocr-height")?.parse().map_err(|_| "Invalid height")?;
    let gray = gray.clone();
    background(move || recognize(&language, w, h, &gray)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::async_runtime::block_on;

    #[test]
    fn recognizes_generated_digits_when_a_language_is_installed() {
        let info = block_on(background(languages)).unwrap();
        let Some(language) = info.languages.into_iter().next() else {
            eprintln!("No Windows OCR language installed, skipping recognition");
            return;
        };
        let two = [0x3e, 0x63, 0x03, 0x03, 0x06, 0x0c, 0x18, 0x30, 0x60, 0x7f];
        let zero = [0x3e, 0x63, 0x63, 0x63, 0x63, 0x63, 0x63, 0x63, 0x63, 0x3e];
        let six = [0x1e, 0x30, 0x60, 0x60, 0x7e, 0x63, 0x63, 0x63, 0x63, 0x3e];
        const WIDTH: usize = 241;
        let mut gray = vec![255; WIDTH * 100];
        for (i, digit) in [two, zero, two, six].iter().enumerate() {
            for y in 0..50 {
                for x in 0..35 {
                    if digit[y / 5] & (0x40 >> (x / 5)) != 0 {
                        gray[(25 + y) * WIDTH + 35 + i * 45 + x] = 0;
                    }
                }
            }
        }
        let page = block_on(background(move || {
            recognize(&language, WIDTH as u32, 100, &gray)
        }))
        .unwrap();
        let words: Vec<_> = page.lines.iter().flat_map(|line| &line.words).collect();
        assert!(page.lines.iter().any(|line| !line.text.is_empty()));
        assert!(words.iter().any(|word| word.0.contains('2')), "{words:?}");
        for (_, x, y, w, h) in words {
            assert!(*x >= 0.0 && *y >= 0.0 && *w > 0.0 && *h > 0.0);
            assert!(x + w <= page.w as f32 && y + h <= page.h as f32);
        }
    }
}
