using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace PdfCopilot {
    internal static class Json {
        internal static Dictionary<string, object> Obj(params object[] fields) {
            var value = new Dictionary<string, object>();
            for (int i = 0; i < fields.Length; i += 2) value.Add((string)fields[i], fields[i + 1]);
            return value;
        }
        internal static object Get(IDictionary<string, object> value, string key) {
            object found; return value != null && value.TryGetValue(key, out found) ? found : null;
        }
        internal static Dictionary<string, object> Map(object value) { return value as Dictionary<string, object>; }
        internal static string Str(object value) { return value as string ?? ""; }
        internal static string Text(IDictionary<string, object> value, string key) { return Str(Get(value, key)); }
        internal static IEnumerable<object> Items(object value) {
            var items = value as IEnumerable;
            if (items != null && !(value is string) && !(value is IDictionary))
                foreach (object item in items) yield return item;
        }
        internal static JavaScriptSerializer Serializer() { return new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024, RecursionLimit = 64 }; }
        internal static Dictionary<string, object> Parse(string value) {
            var parsed = Map(Serializer().DeserializeObject(value));
            if (parsed == null) throw new InvalidDataException("Expected a JSON object.");
            return parsed;
        }
        internal static string Encode(object value) { return Serializer().Serialize(value); }
    }

    // The desktop bridge prefixes each frame with an unsigned 32-bit little-endian byte count.
    internal sealed class NativeFrames {
        internal const int MaxInput = 12 * 1024 * 1024;
        internal const int MaxOutput = 1024 * 1024;
        private readonly Stream input, output;
        private readonly object outputLock = new object();
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        internal NativeFrames(Stream input, Stream output) { this.input = input; this.output = output; }
        private static bool ReadExactly(Stream stream, byte[] buffer, bool allowEof) {
            int at = 0;
            while (at < buffer.Length) {
                int count = stream.Read(buffer, at, buffer.Length - at);
                if (count == 0) {
                    if (allowEof && at == 0) return false;
                    throw new InvalidDataException("Truncated native message.");
                }
                at += count;
            }
            return true;
        }
        internal Dictionary<string, object> Read() {
            var header = new byte[4];
            if (!ReadExactly(input, header, true)) return null;
            uint length = (uint)(header[0] | header[1] << 8 | header[2] << 16 | header[3] << 24);
            if (length == 0 || length > MaxInput) throw new InvalidDataException("Native message exceeds the allowed size.");
            var bytes = new byte[(int)length]; ReadExactly(input, bytes, false);
            try { return Json.Parse(Utf8.GetString(bytes)); }
            finally { Array.Clear(bytes, 0, bytes.Length); }
        }
        internal void WriteTextChunks(string id, string eventName, string text) {
            for (int at = 0; at < text.Length;) {
                int count = Math.Min(32768, text.Length - at);
                if (at + count < text.Length && Char.IsHighSurrogate(text[at + count - 1])) count--;
                Write(Json.Obj("id", id, "event", eventName, "text", text.Substring(at, count)));
                at += count;
            }
        }
        internal void Write(object value) {
            byte[] bytes = Utf8.GetBytes(Json.Encode(value));
            if (bytes.Length >= MaxOutput) throw new InvalidDataException("Native response exceeds the output frame size limit.");
            byte[] header = { (byte)bytes.Length, (byte)(bytes.Length >> 8), (byte)(bytes.Length >> 16), (byte)(bytes.Length >> 24) };
            lock (outputLock) { output.Write(header, 0, 4); output.Write(bytes, 0, bytes.Length); output.Flush(); }
        }
    }
}
