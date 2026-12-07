using System;
using System.Text;

namespace PdfCopilot {
    // Deterministic stand-in for `agy acp`, reached only through the test-only --fake-agy argument
    // (the helper starts it in place of agy under --test-server agy-<mode>). It never contacts Google.
    internal static class AgyFixture {
        // What agy sends, as an ordinary answer, once Google has disabled Antigravity for the account.
        internal const string Notice = "\n⚠ This service has been disabled in this account for violation of Terms of Service. Please submit an appeal to continue using this product.\n\nSubmit Appeal: https://antigravity.google.com/appeal\n";
        private static void Emit(object value) { Console.WriteLine(Json.Encode(value)); Console.Out.Flush(); }
        private static string[] Chunks(string mode) {
            switch (mode) {
                case "notice": return new[] { Notice };
                case "notice-split": return new[] { "\n⚠️", " This serv", "ice has been disabled in this account for violation of Terms of Service. Please submit an appeal to continue using this product.\n\nSubmit Appeal: https://antigravity.google.com/", "appeal/abc\n" };
                case "lookalike": return new[] { "This service has been disabled in this account", " is a sentence this answer quotes; there is no appeal link." };
                case "plain-th": return new[] { "Th", "is answer starts like the notice but is not." };
                default: return new[] { "你好，", "Antigravity。" };
            }
        }
        internal static int Run(string mode) {
            Console.InputEncoding = new UTF8Encoding(false); Console.OutputEncoding = new UTF8Encoding(false);
            string line;
            while ((line = Console.ReadLine()) != null) {
                var message = Json.Parse(line); object id = Json.Get(message, "id"); string method = Json.Text(message, "method");
                var parameters = Json.Map(Json.Get(message, "params"));
                if (id == null) continue; // Notifications such as session/cancel.
                object result;
                if (method == "initialize") result = Json.Obj("protocolVersion", 1, "agentInfo", Json.Obj("name", "agy-fixture", "version", "fixture"));
                else if (method == "session/new") result = Json.Obj("sessionId", Guid.NewGuid().ToString("D"), "models", Json.Obj("availableModels", new[] { Json.Obj("modelId", "fixture-model", "name", "Fixture Model") }));
                else if (method == "session/set_model" || method == "session/close") result = Json.Obj();
                else if (method == "session/prompt") {
                    string session = Json.Text(parameters, "sessionId");
                    if (mode == "notice-error") { Emit(Json.Obj("jsonrpc", "2.0", "id", id, "error", Json.Obj("code", -32603, "message", Notice))); continue; }
                    foreach (string chunk in Chunks(mode))
                        Emit(Json.Obj("jsonrpc", "2.0", "method", "session/update", "params", Json.Obj("sessionId", session, "update", Json.Obj("sessionUpdate", "agent_message_chunk", "content", Json.Obj("type", "text", "text", chunk)))));
                    result = Json.Obj("stopReason", "end_turn");
                } else { Emit(Json.Obj("jsonrpc", "2.0", "id", id, "error", Json.Obj("code", -32601, "message", "Unknown fixture method."))); continue; }
                Emit(Json.Obj("jsonrpc", "2.0", "id", id, "result", result));
            }
            return 0;
        }
    }
}
