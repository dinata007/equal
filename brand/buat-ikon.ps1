# Membuat ulang ikon aplikasi di static/ dari brand/logo.jpeg.
# Jalankan (PowerShell, dari folder proyek): .\brand\buat-ikon.ps1 -Root (Get-Location)
# Pusat tanda ($cx,$cy) disesuaikan bila logo berubah.
param([string]$Root)
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile("$Root\brand\logo.jpeg")
$bmp = New-Object System.Drawing.Bitmap $src
$red = $bmp.GetPixel(30, 30)
"bg color: $($red.R),$($red.G),$($red.B)"

# kotak berpusat di tengah tanda (bbox kira-kira x 343-983, y 195-920 -> pusat 663,557)
$cx = 663; $cy = 557

function Save-Icon([int]$size, [double]$side, [string]$out) {
	$img = New-Object System.Drawing.Bitmap $size, $size
	$g = [System.Drawing.Graphics]::FromImage($img)
	$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
	$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
	$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
	$g.Clear($script:red)
	# bagian sumber (boleh melewati tepi gambar: sisanya sudah merah dari Clear)
	$sx = $script:cx - $side / 2; $sy = $script:cy - $side / 2
	$dst = New-Object System.Drawing.RectangleF 0, 0, $size, $size
	$srcR = New-Object System.Drawing.RectangleF $sx, $sy, $side, $side
	$attr = New-Object System.Drawing.Imaging.ImageAttributes
	$attr.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
	$g.DrawImage($script:bmp, [System.Drawing.Rectangle]::Round($dst), $srcR.X, $srcR.Y, $srcR.Width, $srcR.Height, [System.Drawing.GraphicsUnit]::Pixel, $attr)
	$g.Dispose()
	$img.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
	$img.Dispose()
}

$S = "$Root\static"
Save-Icon 64 1100 "$S\favicon.png"
Save-Icon 180 1100 "$S\apple-touch-icon.png"
Save-Icon 192 1100 "$S\icon-192.png"
Save-Icon 512 1100 "$S\icon-512.png"
# maskable: tanda harus di dalam lingkaran aman 80% -> perkecil (padding merah)
Save-Icon 512 1400 "$S\icon-maskable-512.png"
# sumber untuk icon.svg
$tmp = [System.IO.Path]::GetTempFileName()
Save-Icon 128 1100 $tmp
$b64 = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($tmp))
Remove-Item $tmp
$svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 32 32"><clipPath id="c"><rect width="32" height="32" rx="7"/></clipPath><image clip-path="url(#c)" width="32" height="32" xlink:href="data:image/png;base64,' + $b64 + '"/></svg>'
[System.IO.File]::WriteAllText("$S\icon.svg", $svg + "`n", (New-Object System.Text.UTF8Encoding $false))
$bmp.Dispose(); $src.Dispose()
"ok"
