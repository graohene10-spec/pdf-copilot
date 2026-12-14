using System;
using System.IO;
using PdfCopilot;
using PdfCopilot.Browser;

// Compiled only by browser-host.test.mjs. The same binary stands in for the reader.
internal static class BrowserHostFixture {
    private static int Main(string[] args) {
        string home = AppDomain.CurrentDomain.BaseDirectory;
        if (Path.GetFileName(Environment.GetCommandLineArgs()[0]) == "OpenIntelligence.exe") {
            File.WriteAllText(Path.Combine(home, "launch.tmp"), Json.Encode(args));
            File.Move(Path.Combine(home, "launch.tmp"), Path.Combine(home, "launch.json"));
            return 0;
        }
        if (args.Length == 1 && args[0] == "--limits") {
            const int max = 256 * 1024 * 1024, block = 192 * 1024;
            return Receiver.Fits(max - block, block) && !Receiver.Fits(max - block + 1, block)
                && !Receiver.Fits(0, block + 1) && !Receiver.Fits(0, 0) ? 0 : 1;
        }
        return Program.Run(args, Environment.GetEnvironmentVariable("FIXTURE_NO_LOCAL_DATA") == "1" ? "" : home, 1500);
    }
}
