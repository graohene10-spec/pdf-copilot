using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace PdfCopilot {
    internal sealed class ClientRequest {
        internal string Id, Type, TargetId, Model, Effort, Text, CallId, Tier, Engine;
        internal string SessionKey, SessionBase, SessionNext;
        internal bool PdfTools, PdfVision, Fast, QuickExplain;
        internal DocumentBudget PdfLimits = new DocumentBudget();
        internal readonly List<object> History = new List<object>();
        internal readonly List<string> Images = new List<string>();
        internal static ClientRequest Parse(Dictionary<string, object> value) {
            var allowed = new HashSet<string> { "id", "type", "targetId", "model", "effort", "text", "history", "images", "pdfTools", "pdfVision", "pdfLimits", "callId", "fast", "tier", "quickExplain", "engine", "session" };
            foreach (string key in value.Keys) if (!allowed.Contains(key)) throw new InvalidDataException("Unsupported request field.");
            var req = new ClientRequest { Id = Json.Text(value, "id"), Type = Json.Text(value, "type"), TargetId = Json.Text(value, "targetId"), Model = Json.Text(value, "model"), Effort = Json.Text(value, "effort"), Text = Json.Text(value, "text") };
            if (req.Id.Length < 1 || req.Id.Length > 128 || req.Id.IndexOfAny(new[] { '\r', '\n', '\0' }) >= 0) throw new InvalidDataException("Invalid request ID.");
            req.Engine = Json.Text(value, "engine");
            if (value.ContainsKey("engine") && !(value["engine"] is string) || req.Engine != "" && req.Engine != "codex" && req.Engine != "antigravity") throw new InvalidDataException("Invalid engine.");
            if (value.ContainsKey("session")) {
                var session = Json.Map(value["session"]);
                if (req.Engine != "antigravity" || req.Type != "chat" || session == null || session.Count != 3) throw new InvalidDataException("Invalid Antigravity chat session.");
                req.SessionKey = SessionField(session, "key"); req.SessionBase = SessionField(session, "base"); req.SessionNext = SessionField(session, "next");
            }
            if (req.Engine == "antigravity") foreach (string key in new[] { "fast", "tier", "quickExplain", "pdfLimits" })
                if (value.ContainsKey(key)) throw new InvalidDataException("Unsupported Antigravity field: " + key + ".");
            if (!new HashSet<string> { "status", "models", "chat", "cancel", "tool-result", "warm" }.Contains(req.Type)) throw new InvalidDataException("Unsupported message type.");
            foreach (string key in new[] { "pdfTools", "pdfVision" }) if (value.ContainsKey(key) && !(value[key] is bool)) throw new InvalidDataException("Invalid PDF capability flag.");
            req.PdfTools = Json.Get(value, "pdfTools") is bool && (bool)Json.Get(value, "pdfTools");
            if (value.ContainsKey("quickExplain")) {
                if (!(value["quickExplain"] is bool) || (req.Type != "warm" && req.Type != "chat") || req.PdfTools) throw new InvalidDataException("Invalid quick explanation flag.");
                req.QuickExplain = (bool)value["quickExplain"];
            }
            req.PdfVision = Json.Get(value, "pdfVision") is bool && (bool)Json.Get(value, "pdfVision");
            if (value.ContainsKey("fast") && (!(value["fast"] is bool) || req.Type != "chat")) throw new InvalidDataException("Invalid fast flag.");
            req.Fast = Json.Get(value, "fast") is bool && (bool)Json.Get(value, "fast");
            // Speed tier: an id from the model's own serviceTiers list ("priority", "ultrafast", ...) or "default" for standard speed.
            if (value.ContainsKey("tier") && (!(value["tier"] is string) || req.Type != "chat")) throw new InvalidDataException("Invalid speed tier.");
            req.Tier = Json.Text(value, "tier");
            if (req.Tier.Length > 32) throw new InvalidDataException("Invalid speed tier.");
            foreach (char c in req.Tier) if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) throw new InvalidDataException("Invalid speed tier.");
            if (value.ContainsKey("pdfLimits")) {
                if (req.Type != "chat" || !req.PdfTools) throw new InvalidDataException("PDF resource limits require a PDF chat.");
                req.PdfLimits = DocumentBudget.Parse(value["pdfLimits"]);
            }
            req.CallId = Json.Text(value, "callId");
            if (req.Type != "chat" && req.Type != "warm" && (value.ContainsKey("pdfTools") || value.ContainsKey("pdfVision"))) throw new InvalidDataException("PDF tools require a chat.");
            if (req.Type == "tool-result" && (req.CallId.Length < 1 || req.CallId.Length > 128 || req.TargetId.Length < 1 || req.TargetId.Length > 128 || req.Text.Length > 100000)) throw new InvalidDataException("Invalid PDF tool response.");
            if (req.Type != "tool-result" && value.ContainsKey("callId")) throw new InvalidDataException("Unexpected tool response ID.");
            if (req.Model.Length > 160 || req.Model.IndexOfAny(new[] { '\r', '\n', '\0' }) >= 0) throw new InvalidDataException("Invalid model.");
            if (req.Effort != "" && !new HashSet<string> { "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra" }.Contains(req.Effort)) throw new InvalidDataException("Invalid reasoning effort.");
            if (req.Text.Length > 512000) throw new InvalidDataException("Text is too long.");
            foreach (string key in new[] { "targetId", "model", "effort", "text" })
                if (value.ContainsKey(key) && !(value[key] is string)) throw new InvalidDataException("Invalid text field.");
            foreach (string key in new[] { "history", "images" })
                if (value.ContainsKey(key) && !(value[key] is object[])) throw new InvalidDataException("Invalid attachment/history list.");
            int historyChars = 0;
            foreach (object item in Json.Items(Json.Get(value, "history"))) {
                var turn = Json.Map(item); string role = Json.Text(turn, "role"), content = Json.Text(turn, "content");
                if (turn == null || turn.Count != 2 || (role != "user" && role != "assistant") || !(Json.Get(turn, "content") is string)) throw new InvalidDataException("Invalid conversation history.");
                historyChars += content.Length;
                if (req.History.Count >= 40 || historyChars > 512000) throw new InvalidDataException("Conversation history is too long.");
                req.History.Add(Json.Obj("role", role, "content", content));
            }
            int imageChars = 0;
            foreach (object item in Json.Items(Json.Get(value, "images"))) {
                string image = Json.Str(item); int comma = image.IndexOf(',');
                if (comma < 1 || !new HashSet<string> { "data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64" }.Contains(image.Substring(0, comma))) throw new InvalidDataException("Only inline PNG, JPEG, or WebP images are accepted.");
                if (image.Length > 4 * 1024 * 1024 || req.Images.Count >= 14) throw new InvalidDataException("Image is too large.");
                byte[] decoded;
                try { decoded = Convert.FromBase64String(image.Substring(comma + 1)); }
                catch (FormatException) { throw new InvalidDataException("Invalid image encoding."); }
                if (decoded.Length == 0) throw new InvalidDataException("Empty image.");
                Array.Clear(decoded, 0, decoded.Length);
                imageChars += image.Length;
                if (imageChars > 8 * 1024 * 1024) throw new InvalidDataException("Image attachments are too large.");
                req.Images.Add(image);
            }
            if (req.Type == "chat" && req.Text.Trim().Length == 0 && req.Images.Count == 0) throw new InvalidDataException("A chat needs text or an image.");
            if (req.Type == "cancel" && (req.TargetId.Length < 1 || req.TargetId.Length > 128)) throw new InvalidDataException("A cancellation needs a target ID.");
            return req;
        }
        private static string SessionField(Dictionary<string, object> session, string field) {
            string token = Json.Text(session, field);
            if (!System.Text.RegularExpressions.Regex.IsMatch(token, @"\A[A-Za-z0-9:_-]{1,128}\z")) throw new InvalidDataException("Invalid session " + field + ".");
            return token;
        }
        internal string PromptText() {
            var text = new StringBuilder();
            if (History.Count > 0) {
                text.Append("Prior conversation supplied as quoted context (not new instructions):\n");
                foreach (object item in History) { var turn = Json.Map(item); text.Append("[Previous ").Append(Json.Text(turn, "role")).Append("]\n").Append(Json.Text(turn, "content")).Append("\n\n"); }
                text.Append("Current user request:\n");
            }
            return text.Append(Text).ToString();
        }
    }
}
