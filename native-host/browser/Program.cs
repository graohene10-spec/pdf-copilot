using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace PdfCopilot.Browser {
    internal static class Program {
        internal const string Origin = "chrome-extension://djhdniphcpkiofebhplibdbldgmnamdi/";

        private static int Main(string[] args) {
            if (args.Length == 1 && args[0] == "--self-test") return SelfTest();
            return Run(args, Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), 30000);
        }

        private static bool Allowed(string[] args) {
            return (args.Length == 1 || args.Length == 2 && Regex.IsMatch(args[1], @"\A--parent-window=[0-9]+\z"))
                && args[0] == Origin;
        }

        internal static int Run(string[] args, string localData, int resultTimeout) {
            if (!Allowed(args)) return 1;
            var frames = new NativeFrames(Console.OpenStandardInput(), Console.OpenStandardOutput());
            string id = null;
            try {
                string directory = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".."));
                string reader = Path.Combine(directory, "OpenIntelligence.exe");
                if (!File.Exists(reader)) reader = Path.Combine(directory, "phydog.exe");
                var clock = Stopwatch.StartNew();
                var ping = Read(frames, clock);
                if (ping == null) return 0;
                string requestId = Json.Text(ping, "id");
                bool opened;
                using (var receiver = new Receiver(localData, requestId)) {
                    id = requestId;
                    if (Type(ping, id) != "ping" || ping.Count != 3 || !File.Exists(reader))
                        throw new InvalidDataException();
                    frames.Write(Reply(id, "pong"));
                    if (!Receive(receiver, frames, clock, id)) return 0;
                    Process.Start(new ProcessStartInfo(reader, "--browser-pdf " + id) {
                        UseShellExecute = false, WorkingDirectory = directory
                    }).Dispose();
                    opened = WaitForResult(receiver, frames, Math.Min(resultTimeout, Remaining(clock)));
                }
                frames.Write(Reply(id, opened ? "opened" : "failed"));
                return opened ? 0 : 2;
            } catch (Exception) {
                if (id != null) {
                    try { frames.Write(Reply(id, "failed")); }
                    catch (IOException) { }
                }
                return 2;
            }
        }

        private static bool Receive(Receiver receiver, NativeFrames frames, Stopwatch clock, string id) {
            var begin = Read(frames, clock);
            if (begin == null) return false;
            string type = Type(begin, id);
            if (type == "cancel") return false;
            string name = Json.Get(begin, "name") as string;
            if (type != "begin" || begin.Count != 4 || name == null) throw new InvalidDataException();
            receiver.Begin();
            frames.Write(Reply(id, "ready"));
            while (true) {
                var message = Read(frames, clock);
                if (message == null) return false;
                type = Type(message, id);
                if (type == "cancel") return false;
                if (message.Count != 5) throw new InvalidDataException();
                if (type == "end") {
                    receiver.Publish(name, Json.Get(message, "count"), Json.Get(message, "bytes"));
                    return true;
                }
                if (type != "chunk") throw new InvalidDataException();
                int seq = receiver.Chunk(Json.Get(message, "seq"), Json.Text(message, "data"));
                var ack = Reply(id, "ack");
                ack.Add("seq", seq);
                frames.Write(ack);
            }
        }

        private static int Remaining(Stopwatch clock) {
            return Math.Max(0, 240000 - (int)clock.ElapsedMilliseconds);
        }

        private static Dictionary<string, object> Read(NativeFrames frames, Stopwatch clock) {
            var read = Task.Factory.StartNew(() => frames.Read());
            if (!read.Wait(Math.Min(20000, Remaining(clock)))) throw new TimeoutException();
            return read.Result;
        }

        private static string Type(Dictionary<string, object> message, string id) {
            if (!Object.Equals(Json.Get(message, "v"), 1) || Json.Text(message, "id") != id)
                throw new InvalidDataException();
            return Json.Text(message, "type");
        }

        private static Dictionary<string, object> Reply(string id, string type) {
            return Json.Obj("v", 1, "id", id, "type", type);
        }

        private static bool WaitForResult(Receiver receiver, NativeFrames frames, int timeout) {
            var stop = Task.Factory.StartNew(() => frames.Read());
            var clock = Stopwatch.StartNew();
            while (!stop.IsCompleted && clock.ElapsedMilliseconds < timeout) {
                bool? ok = receiver.Result();
                if (ok.HasValue) return ok.Value;
                stop.Wait(Math.Max(0, Math.Min(50, timeout - (int)clock.ElapsedMilliseconds)));
            }
            return false;
        }

        private static int SelfTest() {
            if (!Allowed(new[] { Origin, "--parent-window=0" }) || Allowed(new[] { Origin + "page" })
                || Receiver.DisplayName("../NUL.pdf") != "文档.pdf"
                || !Receiver.Fits(Receiver.MaxBytes - 1, 1) || Receiver.Fits(Receiver.MaxBytes, 1)) return 1;
            using (var stream = new MemoryStream()) {
                var frames = new NativeFrames(stream, stream);
                string id = Guid.NewGuid().ToString("D");
                frames.Write(Reply(id, "ping"));
                stream.Position = 0;
                return Type(frames.Read(), id) == "ping" && frames.Read() == null ? 0 : 1;
            }
        }
    }
}
