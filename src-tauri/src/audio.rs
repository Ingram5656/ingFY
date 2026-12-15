//! 拾音：采集电脑正在播放的声音（WASAPI 回环），做频谱分析，推给前端驱动拾音灯。
//!
//! - 采集：在默认输出设备上建"输入流"，cpal 在 WASAPI 下会自动用回环模式，
//!   拿到的就是扬声器/耳机里正在放的声音，和用哪个播放器无关。
//! - 分析：每秒约 40 次，取最近 2048 个采样，加汉宁窗做 FFT，
//!   按对数频率分成 64 段（40Hz~16kHz），换算成分贝后做自动增益和起落平滑。
//! - 推送：事件 "audio-levels"，内容是 64 个 0~255 的整数。
//! - 仅在有可见窗口订阅频谱时持有系统音频流并运行 FFT。
//! - 换了输出设备（比如插上耳机）或设备出错时会自动重连。

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use rustfft::{num_complex::Complex, FftPlanner};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const BANDS: usize = 64;
const FFT_SIZE: usize = 2048;
const MIN_FREQ: f32 = 40.0;
const MAX_FREQ: f32 = 16_000.0;
const FRAME: Duration = Duration::from_millis(25);

#[derive(Default)]
pub struct Consumers(Mutex<std::collections::HashSet<String>>);

#[tauri::command]
pub fn audio_demand(window: tauri::WebviewWindow, state: tauri::State<Consumers>, active: bool) {
    state.set(window.label(), active);
}

impl Consumers {
    pub fn set(&self, label: &str, active: bool) {
        let mut set = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if active { set.insert(label.to_owned()); } else { set.remove(label); }
    }

    fn needed(&self, app: &AppHandle) -> bool {
        // Do not hold this lock across native window calls on the event thread.
        let labels = self.0.lock().unwrap_or_else(|e| e.into_inner()).clone();
        labels.iter().any(|label| app.get_webview_window(label)
            .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(true)))
    }
}

struct Shared {
    active: bool,
    samples: VecDeque<f32>,
    sample_rate: f32,
    last_push: Instant,
}

/// 启动采集和分析线程
/// 拾音灯的反应速度 0~100，前端设置里改，50 是默认
pub static RESPONSE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(50);

pub fn start(app: AppHandle) {
    let shared = Arc::new(Mutex::new(Shared {
        active: false,
        samples: VecDeque::with_capacity(FFT_SIZE * 2),
        sample_rate: 48_000.0,
        last_push: Instant::now(),
    }));

    // 采集线程：cpal 的 Stream 不能跨线程，所以建流、保活、重连都在这个线程里
    {
        let shared = shared.clone();
        let app = app.clone();
        std::thread::spawn(move || capture_loop(app, shared));
    }
    // 分析线程
    std::thread::spawn(move || analyze_loop(app, shared));
}

fn device_name(d: &cpal::Device) -> String {
    d.name().unwrap_or_default()
}

fn capture_loop(app: AppHandle, shared: Arc<Mutex<Shared>>) {
    let clients = app.state::<Consumers>();
    loop {
        if !clients.needed(&app) {
            std::thread::sleep(Duration::from_millis(350));
            continue;
        }
        let failed = Arc::new(AtomicBool::new(false));
        match open_stream(shared.clone(), failed.clone()) {
            Ok((stream, name)) => {
                shared.lock().unwrap().active = true;
                let mut last_device = Instant::now();
                loop {
                    std::thread::sleep(Duration::from_millis(350));
                    if !clients.needed(&app) || failed.load(Ordering::Relaxed) { break; }
                    if last_device.elapsed() >= Duration::from_secs(2) {
                        last_device = Instant::now();
                        let current = cpal::default_host().default_output_device()
                            .map(|d| device_name(&d)).unwrap_or_default();
                        if current != name { break; }
                    }
                }
                drop(stream);
                let mut s = shared.lock().unwrap();
                s.active = false;
                s.samples.clear();
            }
            Err(_) => std::thread::sleep(Duration::from_secs(3)),
        }
    }
}

fn open_stream(
    shared: Arc<Mutex<Shared>>,
    failed: Arc<AtomicBool>,
) -> Result<(cpal::Stream, String), String> {
    let host = cpal::default_host();
    let device = host.default_output_device().ok_or("没有找到输出设备")?;
    let name = device_name(&device);
    let supported = device.default_output_config().map_err(|e| e.to_string())?;
    let channels = supported.channels() as usize;
    let sample_format = supported.sample_format();
    shared.lock().unwrap().sample_rate = supported.sample_rate().0 as f32;
    let config: cpal::StreamConfig = supported.into();

    let on_error = {
        let failed = failed.clone();
        move |e: cpal::StreamError| {
            eprintln!("[拾音] 音频流出错：{e}");
            failed.store(true, Ordering::Relaxed);
        }
    };

    // 把多声道混成单声道写进环形缓冲
    fn push<T: Copy>(shared: &Arc<Mutex<Shared>>, data: &[T], channels: usize, to_f32: impl Fn(T) -> f32) {
        let mut s = shared.lock().unwrap();
        for frame in data.chunks(channels.max(1)) {
            let sum: f32 = frame.iter().map(|&x| to_f32(x)).sum();
            s.samples.push_back(sum / frame.len() as f32);
        }
        while s.samples.len() > FFT_SIZE * 2 {
            s.samples.pop_front();
        }
        s.last_push = Instant::now();
    }

    let stream = match sample_format {
        cpal::SampleFormat::F32 => {
            let sh = shared.clone();
            device.build_input_stream(&config, move |d: &[f32], _: &_| push(&sh, d, channels, |x| x), on_error, None)
        }
        cpal::SampleFormat::I16 => {
            let sh = shared.clone();
            device.build_input_stream(
                &config,
                move |d: &[i16], _: &_| push(&sh, d, channels, |x| x as f32 / i16::MAX as f32),
                on_error,
                None,
            )
        }
        cpal::SampleFormat::U16 => {
            let sh = shared.clone();
            device.build_input_stream(
                &config,
                move |d: &[u16], _: &_| push(&sh, d, channels, |x| (x as f32 - 32768.0) / 32768.0),
                on_error,
                None,
            )
        }
        other => return Err(format!("不支持的采样格式 {other:?}")),
    }
    .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    Ok((stream, name))
}

/// Recompute only on output device changes. Narrow-band Bluetooth devices
/// can have a Nyquist frequency far below 16 kHz.
fn band_ranges(sample_rate: f32) -> [(usize, usize, f32); BANDS] {
    let bin_hz = sample_rate.max(1.0) / FFT_SIZE as f32;
    let ratio = MAX_FREQ / MIN_FREQ;
    std::array::from_fn(|b| {
        let f_lo = MIN_FREQ * ratio.powf(b as f32 / BANDS as f32);
        let f_hi = MIN_FREQ * ratio.powf((b + 1) as f32 / BANDS as f32);
        let lo = ((f_lo / bin_hz) as usize).clamp(1, FFT_SIZE / 2);
        let hi = ((f_hi / bin_hz).ceil() as usize).min(FFT_SIZE / 2);
        let tilt = 3.0 * ((f_lo + f_hi) * 0.5 / 1000.0).log2();
        (lo, hi.max(lo), tilt)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bins_stay_in_bounds_even_on_narrowband_devices() {
        for rate in [8000, 16000, 22050, 32000, 44100, 48000, 96000, 192000] {
            let ranges = band_ranges(rate as f32);
            assert!(ranges.iter().all(|&(lo, hi, tilt)| lo >= 1 && lo <= hi && hi <= FFT_SIZE / 2 && tilt.is_finite()));
            assert!(ranges.iter().any(|&(lo, hi, _)| lo < hi));
        }
    }
}

fn analyze_loop(app: AppHandle, shared: Arc<Mutex<Shared>>) {
    let fft = FftPlanner::<f32>::new().plan_fft_forward(FFT_SIZE);
    let hann: Vec<f32> = (0..FFT_SIZE)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / (FFT_SIZE as f32 - 1.0)).cos())
        .collect();
    let mut buf = vec![Complex { re: 0.0f32, im: 0.0f32 }; FFT_SIZE];
    let mut smooth = [0.0f32; BANDS];
    let mut peak = 0.35f32;
    let mut last_sent = [0u8; BANDS];
    let mut samples = [0.0; FFT_SIZE];
    let mut last_rate = 0.0;
    let mut ranges = [(0, 0, 0.0); BANDS];
    let mut scratch = vec![Complex::default(); fft.get_inplace_scratch_len()];

    loop {
        let started = Instant::now();
        let (sample_rate, stale) = {
            let s = shared.lock().unwrap();
            if !s.active {
                drop(s);
                smooth.fill(0.0);
                peak = 0.35;
                last_sent.fill(255);
                std::thread::sleep(Duration::from_millis(150));
                continue;
            }
            let stale = s.samples.len() < FFT_SIZE || s.last_push.elapsed() > Duration::from_millis(200);
            if !stale {
                for (dst, value) in samples.iter_mut().rev().zip(s.samples.iter().rev()) { *dst = *value; }
            }
            (s.sample_rate, stale)
        };

        let mut target = [0.0f32; BANDS];
        if !stale {
            for i in 0..FFT_SIZE {
                buf[i] = Complex { re: samples[i] * hann[i], im: 0.0 };
            }
            fft.process_with_scratch(&mut buf, &mut scratch);
            if last_rate != sample_rate {
                ranges = band_ranges(sample_rate);
                last_rate = sample_rate;
            }
            for (b, &(lo, hi, tilt)) in ranges.iter().enumerate() {
                if lo == hi { continue; }
                let power = buf[lo..hi].iter().map(|c| c.norm_sqr()).fold(0.0f32, f32::max);
                let db = 20.0 * (power.sqrt() / (FFT_SIZE as f32 / 4.0) + 1e-9).log10();
                target[b] = ((db + tilt + 62.0) / 52.0).clamp(0.0, 1.0);
            }

            // 自动增益：音量大小不同的歌，灯的高度都差不多
            let frame_max = target.iter().copied().fold(0.0f32, f32::max);
            peak = frame_max.max(peak * 0.996).max(0.35);
            let gain = 0.92 / peak;
            for v in target.iter_mut() {
                *v = (*v * gain).clamp(0.0, 1.0).powf(1.4);
            }
        }

        // 起快落慢，灯跳得有弹性又不抖。快慢由设置里的"反应速度"决定（50 是原来的 0.65 / 0.16）
        let r = RESPONSE.load(Ordering::Relaxed).min(100) as f32;
        let attack = 0.35 + r / 100.0 * 0.6;
        let release = 0.16 * 2.8f32.powf((r - 50.0) / 50.0);
        for b in 0..BANDS {
            let k = if target[b] > smooth[b] { attack } else { release };
            smooth[b] += (target[b] - smooth[b]) * k;
        }

        let out: [u8; BANDS] = std::array::from_fn(|b| (smooth[b] * 255.0).round() as u8);
        // 完全静音且已经落到底时不再重复推送，省一点开销
        if out != last_sent || out.iter().any(|&v| v > 0) {
            let _ = app.emit("audio-levels", out.to_vec());
            last_sent = out;
        }

        if let Some(rest) = FRAME.checked_sub(started.elapsed()) {
            std::thread::sleep(rest);
        }
    }
}
