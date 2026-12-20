using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

namespace DafAlHaLuachLauncher
{
    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            string electronExe = Path.Combine(baseDir, "node_modules", "electron", "dist", "electron.exe");

            if (!File.Exists(electronExe))
            {
                MessageBox.Show(
                    "Could not find Electron at:\n\n" + electronExe + "\n\n" +
                    "Please make sure you copied the ENTIRE classroom-projector folder (including node_modules).",
                    "דף על הלוח — Missing Files",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = electronExe;
                psi.Arguments = "\"" + baseDir + "\"";
                psi.WorkingDirectory = baseDir;
                psi.UseShellExecute = false;
                if (psi.EnvironmentVariables.ContainsKey("ELECTRON_RUN_AS_NODE"))
                {
                    psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
                }
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Failed to start דף על הלוח:\n\n" + ex.Message,
                    "דף על הלוח — Launch Error",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }
    }
}
