using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

namespace PdfCopilot.Browser {
    internal sealed class Receiver : IDisposable {
        internal const int BlockSize = 192 * 1024;
        internal const int MaxBytes = 256 * 1024 * 1024;
        private const string Magic = "%PDF-";
        private readonly string app, inbox, folder, id;
        private FileStream body;
        private int count, bytes;
        private bool owned, opened;

        // Directory.CreateDirectory also succeeds when another host owns the same ID.
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateDirectory(string path, IntPtr securityAttributes);

        internal Receiver(string localData, string id) {
            Guid uuid;
            if (!Path.IsPathRooted(localData) || !Guid.TryParseExact(id, "D", out uuid) || uuid.ToString("D") != id)
                throw new InvalidDataException();
            this.id = id;
            app = Path.Combine(localData, "com.phydog.reading");
            inbox = Path.Combine(app, "browser-inbox");
            folder = Path.Combine(inbox, id);
        }

        internal static string DisplayName(string name) {
            string leaf = name.Substring(name.LastIndexOfAny(new[] { '/', '\\' }) + 1);
            var clean = new StringBuilder();
            foreach (char c in leaf)
                if (!Char.IsControl(c) && "<>:\"|?*".IndexOf(c) < 0) clean.Append(c);
            string stem = clean.ToString().Trim().TrimEnd('.', ' ');
            if (stem.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase))
                stem = stem.Substring(0, stem.Length - 4);
            if (stem.Length > 120)
                stem = stem.Substring(0, Char.IsHighSurrogate(stem[119]) ? 119 : 120);
            stem = stem.TrimEnd('.', ' ');
            if (stem.Length == 0 || Regex.IsMatch(stem, @"\A(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³]) *(?:\.|$)",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)) return "文档.pdf";
            return stem + ".pdf";
        }

        private static void RejectLink(string path) {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException();
        }

        private void CheckFolder() {
            RejectLink(app);
            RejectLink(inbox);
            RejectLink(folder);
        }

        internal void Begin() {
            Directory.CreateDirectory(app);
            RejectLink(app);
            Directory.CreateDirectory(inbox);
            RejectLink(inbox);
            if (!CreateDirectory(folder, IntPtr.Zero)) throw new Win32Exception();
            owned = true;
            CheckFolder();
            body = new FileStream(Path.Combine(folder, "body.part"), FileMode.CreateNew, FileAccess.Write, FileShare.None);
        }

        internal static bool Fits(int received, int length) {
            return length > 0 && length <= BlockSize && received <= MaxBytes - length;
        }

        internal int Chunk(object sequence, string encoded) {
            if (!count.Equals(sequence) || encoded.Length > BlockSize / 3 * 4) throw new InvalidDataException();
            byte[] data = Convert.FromBase64String(encoded);
            if (!Fits(bytes, data.Length)) throw new InvalidDataException();
            for (int i = 0; i < data.Length && bytes + i < Magic.Length; i++)
                if (data[i] != Magic[bytes + i]) throw new InvalidDataException();
            body.Write(data, 0, data.Length);
            body.Flush();
            bytes += data.Length;
            return count++;
        }

        internal void Publish(string name, object expectedCount, object expectedBytes) {
            if (bytes < Magic.Length || !count.Equals(expectedCount) || !bytes.Equals(expectedBytes))
                throw new InvalidDataException();
            body.Dispose();
            body = null;
            CheckFolder();
            string part = Path.Combine(folder, "body.part");
            RejectLink(part);
            File.Move(part, Path.Combine(folder, "body.pdf"));
            string temp = Path.Combine(folder, "request.tmp");
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write))
            using (var writer = new StreamWriter(file, new UTF8Encoding(false)))
                writer.Write(Json.Encode(Json.Obj("v", 1, "id", id, "name", DisplayName(name))));
            File.Move(temp, Path.Combine(folder, "request.json"));
        }

        internal bool? Result() {
            string path = Path.Combine(folder, "result.json");
            if (!File.Exists(path)) return null;
            CheckFolder();
            RejectLink(path);
            var result = Json.Parse(File.ReadAllText(path));
            opened = Json.Text(result, "id") == id && true.Equals(Json.Get(result, "ok"));
            return opened;
        }

        public void Dispose() {
            if (body != null) body.Dispose();
            if (!owned || opened) return;
            CheckFolder();
            foreach (string file in new[] { "body.part", "body.pdf", "request.tmp", "request.json", "result.json" })
                File.Delete(Path.Combine(folder, file));
            Directory.Delete(folder);
        }
    }
}
