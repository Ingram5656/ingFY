<#
  ingfy 分场景性能测试
  双击 scripts\测性能.cmd 就行（或者：powershell -ExecutionPolicy Bypass -File scripts\perf-scenes.ps1）
  先把 ingfy 打开、放一首歌。脚本会一个一个场景地提示你切到哪里，你切好后按回车，它测一段时间再提示下一个。
  可选参数：-Seconds 40（每个场景测多久，默认 40 秒）  -Every 2（几秒采一次，默认 2 秒）
  统计 ingfy.exe 和它启动的所有 WebView2 进程加起来的内存、CPU，以及能读到时的显卡占用。
  结果存成 scripts\perf-时间.csv，最后打印一张表，整段复制给 Claude 就行。
#>
param([int]$Seconds = 40, [int]$Every = 2)
$ErrorActionPreference = 'SilentlyContinue'
$cores = [Environment]::ProcessorCount

$scenes = @(
  @{ Name = '歌词，拾音灯关';           How = '全屏歌词，顶栏灯效选"关"' },
  @{ Name = '直方图 2D';                How = '灯效选"直方图"，3D 关' },
  @{ Name = '圆环 2D';                  How = '灯效选"圆环"，3D 关' },
  @{ Name = '声波 2D';                  How = '灯效选"声波"，3D 关' },
  @{ Name = '墨晕 2D';                  How = '灯效选"墨晕"，3D 关' },
  @{ Name = '直方图 3D';                How = '灯效选"直方图"，打开 3D' },
  @{ Name = '圆环 3D';                  How = '灯效选"圆环"，打开 3D' },
  @{ Name = '声波 3D';                  How = '灯效选"声波"，打开 3D' },
  @{ Name = '墨晕 3D';                  How = '灯效选"墨晕"，打开 3D' },
  @{ Name = '唱片';                     How = '切到"唱片"，灯效关' },
  @{ Name = '助眠模式，瓢泼大雨';       How = '打开助眠模式，雨量拖到最右，打开打雷和一两种环境音' },
  @{ Name = '只开桌面歌词';             How = '关掉助眠模式，打开桌面歌词，把主窗口缩到托盘' },
  @{ Name = '只开灵动岛';               How = '关掉桌面歌词，打开灵动岛，主窗口留在托盘' }
)

function Get-IngfyTree {
  $all = @(Get-CimInstance Win32_Process)
  $ids = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($p in $all) { if ($p.Name -eq 'ingfy.exe') { [void]$ids.Add([int]$p.ProcessId) } }
  if ($ids.Count -eq 0) { return @() }
  do {
    $added = $false
    foreach ($p in $all) {
      if ($ids.Contains([int]$p.ParentProcessId) -and $ids.Add([int]$p.ProcessId)) { $added = $true }
    }
  } while ($added)
  return @($all | Where-Object { $ids.Contains([int]$_.ProcessId) })
}

# 显卡占用：各个进程在 3D 引擎上的利用率加起来。系统不给读（比如没有这个计数器）时返回 $null
function Get-GpuPercent($pids) {
  try {
    $samples = (Get-Counter '\GPU Engine(*engtype_3D)\Utilization Percentage' -ErrorAction Stop).CounterSamples
  } catch { return $null }
  $sum = 0
  foreach ($s in $samples) {
    foreach ($id in $pids) { if ($s.InstanceName -like "pid_$($id)_*") { $sum += $s.CookedValue } }
  }
  return [math]::Round($sum, 1)
}

if ((Get-IngfyTree).Count -eq 0) { Write-Host '没找到正在运行的 ingfy.exe，先把软件打开、放一首歌，再运行这个脚本。' -ForegroundColor Yellow; exit 1 }

Write-Host ('一共 {0} 个场景，每个测 {1} 秒，大约 {2} 分钟。' -f $scenes.Count, $Seconds, [math]::Ceiling($scenes.Count * ($Seconds + 10) / 60))
Write-Host '测的时候别动鼠标键盘，让歌一直放着。某个场景不想测，提示时输入 s 再回车跳过。'
Write-Host ''

$out = Join-Path $PSScriptRoot ("perf-{0}.csv" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
$results = @()
$i = 0
foreach ($scene in $scenes) {
  $i++
  Write-Host ('[{0}/{1}] {2}' -f $i, $scenes.Count, $scene.Name) -ForegroundColor Cyan
  $answer = Read-Host ('  {0}，切好后按回车' -f $scene.How)
  if ($answer -eq 's') { Write-Host '  跳过'; continue }
  Start-Sleep -Seconds 3   # 让切换动画走完
  $prevCpu = @{}; $prevTime = Get-Date
  $mem = @(); $cpu = @(); $gpu = @()
  $end = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $end) {
    $tree = Get-IngfyTree
    if ($tree.Count -eq 0) { Write-Host 'ingfy 已退出，停止测量。' -ForegroundColor Yellow; break }
    $now = Get-Date; $dt = ($now - $prevTime).TotalSeconds
    $m = 0; $delta = 0; $first = ($prevCpu.Count -eq 0)
    foreach ($p in $tree) {
      $gp = Get-Process -Id $p.ProcessId
      if (-not $gp) { continue }
      $m += $gp.PrivateMemorySize64
      $t = $gp.TotalProcessorTime.TotalSeconds
      if ($prevCpu.ContainsKey($p.ProcessId)) { $delta += $t - $prevCpu[$p.ProcessId] }
      $prevCpu[$p.ProcessId] = $t
    }
    $mem += [math]::Round($m / 1MB, 1)
    if (-not $first -and $dt -gt 0) { $cpu += [math]::Round($delta / $dt / $cores * 100, 1) }
    $g = Get-GpuPercent ($tree | ForEach-Object { $_.ProcessId })
    if ($null -ne $g) { $gpu += $g }
    $prevTime = $now
    Write-Host -NoNewline '.'
    Start-Sleep -Seconds $Every
  }
  Write-Host ''
  if ($mem.Count -eq 0) { break }
  $cpuAvg = ''; $cpuMax = ''; $gpuAvg = '读不到'
  if ($cpu.Count) { $cpuAvg = [math]::Round(($cpu | Measure-Object -Average).Average, 1); $cpuMax = ($cpu | Measure-Object -Maximum).Maximum }
  if ($gpu.Count) { $gpuAvg = [math]::Round(($gpu | Measure-Object -Average).Average, 1) }
  $row = [pscustomobject]@{
    '场景' = $scene.Name
    '内存MB' = [math]::Round(($mem | Measure-Object -Average).Average, 0)
    '内存最高MB' = ($mem | Measure-Object -Maximum).Maximum
    'CPU平均%' = $cpuAvg
    'CPU最高%' = $cpuMax
    '显卡平均%' = $gpuAvg
  }
  $results += $row
  Write-Host ('  内存 {0} MB，CPU 平均 {1}%，显卡平均 {2}' -f $row.'内存MB', $row.'CPU平均%', $row.'显卡平均%')
  if ((Get-IngfyTree).Count -eq 0) { break }
}

if ($results.Count -eq 0) { exit 0 }
$results | Export-Csv -Path $out -NoTypeInformation -Encoding UTF8
Write-Host ''
Write-Host '==== 结果 ====' -ForegroundColor Cyan
$results | Format-Table -AutoSize
Write-Host ('CPU 按全部 {0} 个核算；显卡是 3D 引擎的占用。' -f $cores)
Write-Host "数据也存在 $out"
Write-Host '把上面这张表整段复制给 Claude 就行。'
