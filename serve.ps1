# ============================================================
#  脑力画像 · 本地离线服务器
#  ------------------------------------------------------------
#  为什么需要它：
#    1) 浏览器在 file:// 下禁止 fetch 本地文件，模型权重读不进来；
#    2) 不加 COOP/COEP 两个响应头，就拿不到 SharedArrayBuffer，
#       WASM 只能单线程跑（约 1 token/s）；加上后可多线程。
#
#  依赖：只用 Windows 自带的 PowerShell，不需要装 Python / Node。
#  权限：只监听 127.0.0.1，不需要管理员。
# ============================================================
param(
  [int]$Port = 8765,
  [string]$Root = "",
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
if ([string]::IsNullOrWhiteSpace($Root)) { $Root = $PSScriptRoot }
$Root = [System.IO.Path]::GetFullPath($Root)

$MIME = @{
  ".html" = "text/html; charset=utf-8"
  ".htm"  = "text/html; charset=utf-8"
  ".js"   = "text/javascript; charset=utf-8"
  ".mjs"  = "text/javascript; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".wasm" = "application/wasm"
  ".onnx" = "application/octet-stream"
  ".data" = "application/octet-stream"
  ".bin"  = "application/octet-stream"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".svg"  = "image/svg+xml"
  ".ico"  = "image/x-icon"
  ".txt"  = "text/plain; charset=utf-8"
  ".woff2"= "font/woff2"
}

# ---------- 找一个没被占用的端口 ----------
function Find-FreePort([int]$start) {
  for ($p = $start; $p -lt $start + 40; $p++) {
    try {
      $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
      $l.Start(); $l.Stop(); return $p
    } catch { }
  }
  throw "找不到可用端口（$start - $($start+40) 全被占用）"
}

$Port = Find-FreePort $Port
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
$listener.Start(64)

# ---------- 每次请求的处理逻辑（自包含，供 Runspace 使用） ----------
$Handler = {
  param($Client, $Root, $MimeTable)

  $stream = $null
  try {
    $Client.ReceiveTimeout = 30000
    $Client.SendTimeout = 300000
    $Client.NoDelay = $true
    $stream = $Client.GetStream()

    # --- 读请求头（逐字节读到空行为止，避免一次 Read 读不全） ---
    $buf = New-Object byte[] 1
    $raw = New-Object System.Text.StringBuilder
    $guard = 0
    while ($guard -lt 65536) {
      $guard++
      $n = $stream.Read($buf, 0, 1)
      if ($n -le 0) { break }
      [void]$raw.Append([char]$buf[0])
      $len = $raw.Length
      if ($len -ge 4 -and $raw[$len-1] -eq "`n" -and $raw[$len-2] -eq "`r" -and
          $raw[$len-3] -eq "`n" -and $raw[$len-4] -eq "`r") { break }
    }
    $head = $raw.ToString()
    if ([string]::IsNullOrWhiteSpace($head)) { return }

    $lines = $head -split "`r`n"
    $requestLine = $lines[0]
    $parts = $requestLine -split " "
    if ($parts.Length -lt 2) { return }
    $method = $parts[0].ToUpper()
    $target = $parts[1]

    # --- 解析 Range ---
    $rangeStart = -1
    $rangeEnd = -1
    foreach ($ln in $lines) {
      if ($ln -match "^\s*Range\s*:\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$") {
        if ($matches[1] -ne "") { $rangeStart = [int64]$matches[1] }
        if ($matches[2] -ne "") { $rangeEnd = [int64]$matches[2] }
        if ($rangeStart -lt 0 -and $rangeEnd -gt 0) {
          # bytes=-N 表示最后 N 字节，简化处理：从头给
          $rangeStart = 0
        }
        break
      }
    }

    # --- 路径解析 ---
    $path = $target
    $qi = $path.IndexOf("?")
    if ($qi -ge 0) { $path = $path.Substring(0, $qi) }
    $path = [System.Uri]::UnescapeDataString($path)
    if ($path -eq "/" -or $path -eq "") { $path = "/index.html" }
    $path = $path.Replace("/", [System.IO.Path]::DirectorySeparatorChar)
    if ($path.StartsWith([System.IO.Path]::DirectorySeparatorChar)) {
      $path = $path.Substring(1)
    }
    $full = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($Root, $path))

    if (-not $full.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
      $body = [System.Text.Encoding]::UTF8.GetBytes("403 Forbidden")
      $hdr = "HTTP/1.1 403 Forbidden`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n"
      $hb = [System.Text.Encoding]::ASCII.GetBytes($hdr)
      $stream.Write($hb, 0, $hb.Length); $stream.Write($body, 0, $body.Length)
      return
    }

    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
      $body = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found: $path")
      $hdr = "HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n"
      $hb = [System.Text.Encoding]::ASCII.GetBytes($hdr)
      $stream.Write($hb, 0, $hb.Length); $stream.Write($body, 0, $body.Length)
      return
    }

    $ext = [System.IO.Path]::GetExtension($full).ToLower()
    $mime = $MimeTable[$ext]
    if (-not $mime) { $mime = "application/octet-stream" }

    $fi = New-Object System.IO.FileInfo($full)
    $total = $fi.Length

    # 大文件走长缓存（模型 1GB 级，重复刷新不该重下）
    $cache = "no-cache"
    if ($ext -eq ".onnx" -or $ext -eq ".wasm" -or $ext -eq ".data" -or $ext -eq ".bin") {
      $cache = "public, max-age=31536000, immutable"
    }

    $isPartial = $false
    $start = 0
    $end = $total - 1
    if ($rangeStart -ge 0) {
      $start = $rangeStart
      if ($rangeEnd -ge 0 -and $rangeEnd -lt $total) { $end = $rangeEnd }
      if ($start -gt $end -or $start -ge $total) {
        $hdr = "HTTP/1.1 416 Range Not Satisfiable`r`nContent-Range: bytes */$total`r`nContent-Length: 0`r`nConnection: close`r`n`r`n"
        $hb = [System.Text.Encoding]::ASCII.GetBytes($hdr)
        $stream.Write($hb, 0, $hb.Length)
        return
      }
      $isPartial = $true
    }

    $count = $end - $start + 1

    $sb = New-Object System.Text.StringBuilder
    if ($isPartial) {
      [void]$sb.Append("HTTP/1.1 206 Partial Content`r`n")
      [void]$sb.Append("Content-Range: bytes $start-$end/$total`r`n")
    } else {
      [void]$sb.Append("HTTP/1.1 200 OK`r`n")
    }
    [void]$sb.Append("Content-Type: $mime`r`n")
    [void]$sb.Append("Content-Length: $count`r`n")
    [void]$sb.Append("Accept-Ranges: bytes`r`n")
    # 这两行是 SharedArrayBuffer 的开关：没有它们，WASM 只能单线程
    [void]$sb.Append("Cross-Origin-Opener-Policy: same-origin`r`n")
    [void]$sb.Append("Cross-Origin-Embedder-Policy: require-corp`r`n")
    [void]$sb.Append("Cross-Origin-Resource-Policy: same-origin`r`n")
    [void]$sb.Append("Cache-Control: $cache`r`n")
    [void]$sb.Append("Connection: close`r`n`r`n")

    $hb = [System.Text.Encoding]::ASCII.GetBytes($sb.ToString())
    $stream.Write($hb, 0, $hb.Length)

    if ($method -ne "HEAD") {
      $fs = [System.IO.File]::Open($full, [System.IO.FileMode]::Open,
                                   [System.IO.FileAccess]::Read,
                                   [System.IO.FileShare]::ReadWrite)
      try {
        [void]$fs.Seek($start, [System.IO.SeekOrigin]::Begin)
        $chunk = New-Object byte[] 262144
        $left = $count
        while ($left -gt 0) {
          $want = [Math]::Min([int64]$chunk.Length, $left)
          $got = $fs.Read($chunk, 0, [int]$want)
          if ($got -le 0) { break }
          $stream.Write($chunk, 0, $got)
          $left -= $got
        }
      } finally { $fs.Close() }
    }
    $stream.Flush()
  } catch {
    # 浏览器提前断开 / 404 探测，忽略
  } finally {
    try { if ($stream) { $stream.Close() } } catch { }
    try { $Client.Close() } catch { }
  }
}

# ---------- 连接池 ----------
$runspacePool = [runspacefactory]::CreateRunspacePool(1, 12)
$runspacePool.Open()
$jobs = New-Object System.Collections.ArrayList

Write-Host ""
Write-Host "  脑力画像 · 离线服务已启动" -ForegroundColor Green
Write-Host "  ------------------------------------------"
Write-Host "  地址：  http://127.0.0.1:$Port/"
Write-Host "  根目录：$Root"
Write-Host "  多线程：已开启（COOP/COEP 已注入）"
Write-Host "  ------------------------------------------"
Write-Host "  关闭窗口即停止服务" -ForegroundColor DarkGray
Write-Host ""

# 自动打开浏览器
if (-not $NoBrowser) {
  try { Start-Process "http://127.0.0.1:$Port/index.html" } catch { }
}

while ($true) {
  try {
    $client = $listener.AcceptTcpClient()
  } catch {
    break
  }
  $ps = [powershell]::Create()
  $ps.RunspacePool = $runspacePool
  [void]$ps.AddScript($Handler).AddArgument($client).AddArgument($Root).AddArgument($MIME)
  $handle = $ps.BeginInvoke()
  [void]$jobs.Add(@{ PS = $ps; Handle = $handle })

  # 清理已完成的任务，避免内存堆积
  if ($jobs.Count -gt 64) {
    $keep = New-Object System.Collections.ArrayList
    foreach ($j in $jobs) {
      if ($j.Handle.IsCompleted) { try { $j.PS.Dispose() } catch { } }
      else { [void]$keep.Add($j) }
    }
    $jobs = $keep
  }
}
