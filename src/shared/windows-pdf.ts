// Pages of a scanned PDF as pictures on a Windows PC without poppler (E-2316): Windows opens PDFs itself (Windows.Data.Pdf, there since
// Windows 10), so nothing has to be installed. In a PowerShell of its own, with a time limit and without IMPEX's environment.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

/** What is drawn stands in four lines before it (`orders`). A page: .jpeg, and .bmp to see whether anything is on it. */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapEncoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  $of = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
  $withResult = ($of | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
  $without = ($of | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
  function Get-Result($operation, $type) { $task = $withResult.MakeGenericMethod($type).Invoke($null, @($operation)); $task.Wait(); $task.Result }
  $file = Get-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($source)) ([Windows.Storage.StorageFile])
  $pdf = Get-Result ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
} catch { exit 3 }
$last = [Math]::Min([int]$pdf.PageCount, $from + $count - 1)
for ($n = $from; $n -le $last; $n++) {
  try {
    $page = $pdf.GetPage($n - 1)
    $scale = $pixels / [Math]::Max($page.Size.Width, $page.Size.Height)
    foreach ($kind in 'Bmp', 'Jpeg') {
      $how = New-Object Windows.Data.Pdf.PdfPageRenderOptions
      $how.DestinationWidth = [uint32][Math]::Max(1, $page.Size.Width * $scale)
      $how.DestinationHeight = [uint32][Math]::Max(1, $page.Size.Height * $scale)
      $how.BitmapEncoderId = [Windows.Graphics.Imaging.BitmapEncoder]::"$($kind)EncoderId"
      $to = "$source-$n.$($kind.ToLower())"
      $stream = [System.IO.File]::Open("$to.part", 'Create', 'ReadWrite')
      try { $without.Invoke($null, @($page.RenderToStreamAsync([System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($stream), $how))).Wait(); $stream.Flush() } finally { $stream.Dispose() }
      Move-Item -LiteralPath "$to.part" -Destination $to
    }
    $page.Dispose()
  } catch { exit 4 }
}
if ($last -lt $from) { exit 5 }
exit 0
`;

/** Whether a picture without packing (BMP, 24 or 32 bits a dot) is one colour all over. */
export function bmpIsOneColour(b: Buffer): boolean {
  if (b.length < 54 || b.toString("latin1", 0, 2) !== "BM") return false;
  const start = b.readUInt32LE(10), wide = b.readInt32LE(18), high = Math.abs(b.readInt32LE(22)), size = b.readUInt16LE(28) / 8;
  if (size !== 3 && size !== 4) return false;
  const row = Math.ceil((wide * size) / 4) * 4;
  if (b.length < start + row * high) return false;
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) for (let c = 0; c < 3; c++) if (Math.abs(b[start + y * row + x * size + c]! - b[start + c]!) > 8) return false;
  return true;
}

/** The pages from `from` on, at most `count`: a JPEG, "empty" or, for the last of the list, "lost". Undefined when Windows cannot open the file or the first page asked for. */
export async function windowsPages(src: string, from: number, count: number, pixels: number, ms: number, run: typeof spawn = spawn): Promise<(Buffer | "empty" | "lost")[] | undefined> {
  if (ms < 1) return undefined;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(?:PATH|TMP|TEMP|SYSTEMROOT|SYSTEMDRIVE|WINDIR|PATHEXT|USERPROFILE|LOCALAPPDATA|APPDATA)$/i.test(k)));
  // The path goes in as base64, so that no sign in it can be read as part of the script.
  const orders = `$source = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(src).toString("base64")}'))\n$from = ${Math.trunc(from)}\n$count = ${Math.trunc(count)}\n$pixels = ${Math.trunc(pixels)}\n`;
  const code = await new Promise<number | undefined>((resolve) => {
    const p = run("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(orders + SCRIPT, "utf16le").toString("base64")], { stdio: "ignore", timeout: ms, killSignal: "SIGKILL", windowsHide: true, env });
    p.on("error", () => resolve(undefined));
    p.on("close", (c) => resolve(c ?? undefined));
  });
  if (code === 5) return [];
  if (code === 3) return undefined;
  const pages: (Buffer | "empty" | "lost")[] = [];
  for (let n = from; n < from + count && existsSync(`${src}-${n}.jpeg`); n++) pages.push(bmpIsOneColour(readFileSync(`${src}-${n}.bmp`)) ? "empty" : readFileSync(`${src}-${n}.jpeg`));
  if (code !== 0 && pages.length < count) { if (!pages.length && from === 1) return undefined; pages.push("lost"); }
  return pages;
}
