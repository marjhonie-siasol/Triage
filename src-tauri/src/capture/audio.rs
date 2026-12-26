use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

/// Target AAC-input PCM format for Media Foundation audio muxing.
pub const OUTPUT_SAMPLE_RATE: u32 = 48_000;
pub const OUTPUT_CHANNELS: u16 = 2;
pub const OUTPUT_BITS_PER_SAMPLE: u16 = 16;
pub const AAC_BITRATE_BPS: u32 = 192_000;

/// Cap the buffered loopback PCM queue (~2 seconds of 48kHz stereo i16)
/// so memory usage remains bounded even under heavy disk/encoder load.
const MAX_QUEUED_SAMPLES: usize = (OUTPUT_SAMPLE_RATE as usize) * (OUTPUT_CHANNELS as usize) * 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AudioSampleFormat {
    Float32,
    Int16,
    Int24,
    Int32,
}

/// Thread-safe bounded stereo i16 PCM ring between the WASAPI loopback thread
/// and the Media Foundation muxing thread.
pub struct SharedAudioBuffer {
    samples: Mutex<VecDeque<i16>>,
}

impl SharedAudioBuffer {
    pub fn new() -> Self {
        Self {
            samples: Mutex::new(VecDeque::with_capacity(OUTPUT_SAMPLE_RATE as usize)),
        }
    }

    pub fn push_samples(&self, incoming: &[i16]) {
        if incoming.is_empty() {
            return;
        }
        let mut guard = self.samples.lock().unwrap_or_else(|e| e.into_inner());
        guard.extend(incoming.iter().copied());
        if guard.len() > MAX_QUEUED_SAMPLES {
            let excess = guard.len() - MAX_QUEUED_SAMPLES;
            // Keep stereo L/R alignment when trimming oldest excess samples.
            let trim = excess + (excess % 2);
            let actual = trim.min(guard.len());
            guard.drain(..actual);
        }
    }

    pub fn push_silence_frames(&self, frame_count: usize) {
        if frame_count == 0 {
            return;
        }
        let sample_count = frame_count.saturating_mul(OUTPUT_CHANNELS as usize);
        let mut guard = self.samples.lock().unwrap_or_else(|e| e.into_inner());
        let cap = sample_count.min(MAX_QUEUED_SAMPLES);
        guard.extend(std::iter::repeat_n(0i16, cap));
        if guard.len() > MAX_QUEUED_SAMPLES {
            let excess = guard.len() - MAX_QUEUED_SAMPLES;
            let trim = excess + (excess % 2);
            let actual = trim.min(guard.len());
            guard.drain(..actual);
        }
    }

    /// Drains `frame_count` stereo frames (`frame_count * 2` samples) into `out`,
    /// padding any shortfall with zeroed silence so video muxing never stalls on
    /// silent desktops or missing/disconnected audio endpoints.
    pub fn drain_or_pad(&self, frame_count: usize, out: &mut Vec<i16>) {
        let needed = frame_count.saturating_mul(OUTPUT_CHANNELS as usize);
        out.clear();
        out.reserve(needed);

        let mut guard = self.samples.lock().unwrap_or_else(|e| e.into_inner());
        let avail = guard.len().min(needed);
        // Ensure we only drain whole stereo frame pairs.
        let take = avail - (avail % 2);
        for _ in 0..take {
            if let Some(s) = guard.pop_front() {
                out.push(s);
            }
        }
        drop(guard);

        if out.len() < needed {
            out.resize(needed, 0);
        }
    }
}

fn float_to_i16(sample: f32) -> i16 {
    if !sample.is_finite() {
        return 0;
    }
    (sample.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

fn read_sample_f32(raw: &[u8], offset: usize, format: AudioSampleFormat) -> f32 {
    match format {
        AudioSampleFormat::Float32 => {
            if offset + 4 <= raw.len() {
                f32::from_le_bytes([
                    raw[offset],
                    raw[offset + 1],
                    raw[offset + 2],
                    raw[offset + 3],
                ])
            } else {
                0.0
            }
        }
        AudioSampleFormat::Int16 => {
            if offset + 2 <= raw.len() {
                i16::from_le_bytes([raw[offset], raw[offset + 1]]) as f32 / 32768.0
            } else {
                0.0
            }
        }
        AudioSampleFormat::Int24 => {
            if offset + 3 <= raw.len() {
                let b0 = raw[offset] as i32;
                let b1 = (raw[offset + 1] as i32) << 8;
                let b2 = (raw[offset + 2] as i8 as i32) << 16;
                ((b0 | b1 | b2) as f32) / 8_388_608.0
            } else {
                0.0
            }
        }
        AudioSampleFormat::Int32 => {
            if offset + 4 <= raw.len() {
                i32::from_le_bytes([
                    raw[offset],
                    raw[offset + 1],
                    raw[offset + 2],
                    raw[offset + 3],
                ]) as f32
                    / 2_147_483_648.0
            } else {
                0.0
            }
        }
    }
}

fn bytes_per_sample(format: AudioSampleFormat) -> usize {
    match format {
        AudioSampleFormat::Float32 => 4,
        AudioSampleFormat::Int16 => 2,
        AudioSampleFormat::Int24 => 3,
        AudioSampleFormat::Int32 => 4,
    }
}

/// Computes the resampled 48 kHz output frame count for `src_frames` at `src_sample_rate`.
pub fn resampled_frame_count(src_frames: usize, src_sample_rate: u32) -> usize {
    if src_frames == 0 || src_sample_rate == 0 {
        return 0;
    }
    if src_sample_rate == OUTPUT_SAMPLE_RATE {
        return src_frames;
    }
    ((src_frames as f64) * (OUTPUT_SAMPLE_RATE as f64) / (src_sample_rate as f64))
        .round()
        .max(1.0) as usize
}

/// Converts raw WASAPI PCM/float frames of any channel count & sample rate into
/// 48 kHz stereo 16-bit PCM samples appended to `out`.
pub fn convert_and_resample_to_48k_stereo_i16(
    raw: &[u8],
    format: AudioSampleFormat,
    src_channels: u16,
    src_sample_rate: u32,
    out: &mut Vec<i16>,
) {
    out.clear();
    if src_channels == 0 || src_sample_rate == 0 {
        return;
    }

    let bps = bytes_per_sample(format);
    let frame_bytes = (src_channels as usize).saturating_mul(bps);
    if frame_bytes == 0 || raw.len() < frame_bytes {
        return;
    }
    let src_frames = raw.len() / frame_bytes;
    if src_frames == 0 {
        return;
    }

    // Downmix / expand each source frame to stereo f32 (L, R).
    let mut stereo_src = Vec::with_capacity(src_frames * 2);
    for frame in 0..src_frames {
        let base = frame * frame_bytes;
        let (left, right) = if src_channels == 1 {
            let s = read_sample_f32(raw, base, format);
            (s, s)
        } else if src_channels == 2 {
            (
                read_sample_f32(raw, base, format),
                read_sample_f32(raw, base + bps, format),
            )
        } else {
            // Multi-channel mixdown (e.g. 5.1 / 7.1): preserve front L/R + fold center/surrounds softly.
            let mut l = read_sample_f32(raw, base, format);
            let mut r = read_sample_f32(raw, base + bps, format);
            if src_channels >= 3 {
                let center = read_sample_f32(raw, base + 2 * bps, format) * 0.707;
                l += center;
                r += center;
            }
            for ch in 4..(src_channels as usize) {
                let s = read_sample_f32(raw, base + ch * bps, format) * 0.5;
                if ch % 2 == 0 {
                    l += s;
                } else {
                    r += s;
                }
            }
            (l.clamp(-1.0, 1.0), r.clamp(-1.0, 1.0))
        };
        stereo_src.push(left);
        stereo_src.push(right);
    }

    if src_sample_rate == OUTPUT_SAMPLE_RATE {
        out.reserve(src_frames * 2);
        for s in stereo_src {
            out.push(float_to_i16(s));
        }
        return;
    }

    let out_frames = resampled_frame_count(src_frames, src_sample_rate);
    out.reserve(out_frames * 2);

    let ratio = (src_sample_rate as f64) / (OUTPUT_SAMPLE_RATE as f64);
    let max_idx = src_frames.saturating_sub(1);
    for i in 0..out_frames {
        let pos = (i as f64) * ratio;
        let i0 = (pos.floor() as usize).min(max_idx);
        let i1 = (i0 + 1).min(max_idx);
        let frac = (pos - i0 as f64) as f32;
        let inv = 1.0 - frac;

        let l = stereo_src[i0 * 2] * inv + stereo_src[i1 * 2] * frac;
        let r = stereo_src[i0 * 2 + 1] * inv + stereo_src[i1 * 2 + 1] * frac;
        out.push(float_to_i16(l));
        out.push(float_to_i16(r));
    }
}

#[cfg(windows)]
mod platform {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::thread::{self, JoinHandle};
    use std::time::Duration;

    use windows::Win32::Foundation::{RPC_E_CHANGED_MODE, S_FALSE, S_OK};
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
    };
    use windows::Win32::Media::KernelStreaming::{
        KSDATAFORMAT_SUBTYPE_PCM, WAVE_FORMAT_EXTENSIBLE,
    };
    use windows::Win32::Media::Multimedia::{
        KSDATAFORMAT_SUBTYPE_IEEE_FLOAT, WAVE_FORMAT_IEEE_FLOAT,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED,
    };

    use super::{
        convert_and_resample_to_48k_stereo_i16, resampled_frame_count, AudioSampleFormat,
        SharedAudioBuffer,
    };

    const WAVE_FORMAT_PCM_TAG: u16 = 1;

    struct ComGuard {
        should_uninit: bool,
    }

    impl ComGuard {
        fn init_multithreaded() -> Result<Self, String> {
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            if hr == S_OK || hr == S_FALSE {
                Ok(Self { should_uninit: true })
            } else if hr == RPC_E_CHANGED_MODE {
                Ok(Self {
                    should_uninit: false,
                })
            } else {
                Err(format!("CoInitializeEx failed in WASAPI thread: {hr:?}"))
            }
        }
    }

    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe { CoUninitialize() };
            }
        }
    }

    /// RAII guard for `WAVEFORMATEX` allocated by `IAudioClient::GetMixFormat`.
    struct CoTaskMemGuard(*mut WAVEFORMATEX);

    impl Drop for CoTaskMemGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CoTaskMemFree(Some(self.0 as *const _)) };
            }
        }
    }

    fn detect_sample_format(fmt: *const WAVEFORMATEX) -> Option<AudioSampleFormat> {
        let base = unsafe { std::ptr::read_unaligned(fmt) };
        let tag = base.wFormatTag;
        let bits = base.wBitsPerSample;

        if tag == WAVE_FORMAT_IEEE_FLOAT as u16 && bits == 32 {
            return Some(AudioSampleFormat::Float32);
        }
        if tag == WAVE_FORMAT_PCM_TAG {
            return match bits {
                16 => Some(AudioSampleFormat::Int16),
                24 => Some(AudioSampleFormat::Int24),
                32 => Some(AudioSampleFormat::Int32),
                _ => None,
            };
        }
        if tag == WAVE_FORMAT_EXTENSIBLE as u16 {
            let ext = unsafe { std::ptr::read_unaligned(fmt as *const WAVEFORMATEXTENSIBLE) };
            let sub = ext.SubFormat;
            if sub == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT && bits == 32 {
                return Some(AudioSampleFormat::Float32);
            }
            if sub == KSDATAFORMAT_SUBTYPE_PCM {
                return match bits {
                    16 => Some(AudioSampleFormat::Int16),
                    24 => Some(AudioSampleFormat::Int24),
                    32 => Some(AudioSampleFormat::Int32),
                    _ => None,
                };
            }
        }
        None
    }

    pub struct WasapiLoopbackHandle {
        stop_flag: Arc<AtomicBool>,
        thread: Option<JoinHandle<()>>,
    }

    impl WasapiLoopbackHandle {
        /// Starts system-audio-only WASAPI loopback capture on the default render
        /// endpoint (`eRender` + `eConsole` + `AUDCLNT_STREAMFLAGS_LOOPBACK`).
        /// Never opens a microphone (`eCapture`). Degrades cleanly if no render endpoint
        /// is available or if the endpoint disconnects mid-recording.
        pub fn start(buffer: Arc<SharedAudioBuffer>) -> Self {
            let stop_flag = Arc::new(AtomicBool::new(false));
            let worker_stop = Arc::clone(&stop_flag);

            let thread = thread::Builder::new()
                .name("triage-wasapi-loopback".to_string())
                .spawn(move || {
                    let Ok(_com) = ComGuard::init_multithreaded() else {
                        return;
                    };
                    let _ = run_loopback_session(&worker_stop, &buffer);
                })
                .ok();

            Self { stop_flag, thread }
        }

        pub fn stop(mut self) {
            self.stop_flag.store(true, Ordering::Release);
            if let Some(handle) = self.thread.take() {
                let _ = handle.join();
            }
        }
    }

    impl Drop for WasapiLoopbackHandle {
        fn drop(&mut self) {
            self.stop_flag.store(true, Ordering::Release);
            if let Some(handle) = self.thread.take() {
                let _ = handle.join();
            }
        }
    }

    fn run_loopback_session(
        stop_flag: &AtomicBool,
        buffer: &SharedAudioBuffer,
    ) -> Result<(), String> {
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("Failed creating MMDeviceEnumerator: {e}"))?;

            // Strictly eRender + eConsole: system/computer audio loopback ONLY, never microphone.
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .map_err(|e| format!("No default render audio endpoint available: {e}"))?;

            let audio_client: IAudioClient = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("Failed activating IAudioClient: {e}"))?;

            let mix_ptr = audio_client
                .GetMixFormat()
                .map_err(|e| format!("GetMixFormat failed: {e}"))?;
            let _mix_guard = CoTaskMemGuard(mix_ptr);

            let mix = std::ptr::read_unaligned(mix_ptr);
            let format_tag = mix.wFormatTag;
            let bits_per_sample = mix.wBitsPerSample;
            let Some(sample_format) = detect_sample_format(mix_ptr) else {
                return Err(format!(
                    "Unsupported WASAPI mix format tag={format_tag} bits={bits_per_sample}"
                ));
            };
            let src_channels = mix.nChannels;
            let src_sample_rate = mix.nSamplesPerSec;
            let frame_bytes = mix.nBlockAlign as usize;

            // 100ms shared-mode loopback buffer.
            audio_client
                .Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_LOOPBACK,
                    1_000_000,
                    0,
                    mix_ptr,
                    None,
                )
                .map_err(|e| format!("IAudioClient::Initialize loopback failed: {e}"))?;

            let capture_client: IAudioCaptureClient = audio_client
                .GetService()
                .map_err(|e| format!("GetService(IAudioCaptureClient) failed: {e}"))?;

            audio_client
                .Start()
                .map_err(|e| format!("IAudioClient::Start failed: {e}"))?;

            let mut scratch: Vec<i16> = Vec::with_capacity(4096);

            while !stop_flag.load(Ordering::Acquire) {
                let mut had_packet = false;
                while !stop_flag.load(Ordering::Acquire) {
                    let packet_frames = match capture_client.GetNextPacketSize() {
                        Ok(n) => n,
                        Err(_) => {
                            // Endpoint disconnected/invalidated: stop gracefully so video continues.
                            let _ = audio_client.Stop();
                            return Ok(());
                        }
                    };
                    if packet_frames == 0 {
                        break;
                    }
                    had_packet = true;

                    let mut data_ptr: *mut u8 = std::ptr::null_mut();
                    let mut num_frames: u32 = 0;
                    let mut flags: u32 = 0;
                    if capture_client
                        .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                        .is_err()
                    {
                        let _ = audio_client.Stop();
                        return Ok(());
                    }

                    let is_silent = (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0;
                    if num_frames > 0 {
                        if is_silent {
                            // Preserve exact pause timing in the ring buffer for silent WASAPI packets.
                            let out_frames =
                                resampled_frame_count(num_frames as usize, src_sample_rate);
                            buffer.push_silence_frames(out_frames);
                        } else if !data_ptr.is_null() {
                            let byte_len = (num_frames as usize).saturating_mul(frame_bytes);
                            let slice = std::slice::from_raw_parts(data_ptr, byte_len);
                            convert_and_resample_to_48k_stereo_i16(
                                slice,
                                sample_format,
                                src_channels,
                                src_sample_rate,
                                &mut scratch,
                            );
                            buffer.push_samples(&scratch);
                        }
                    }

                    if capture_client.ReleaseBuffer(num_frames).is_err() {
                        let _ = audio_client.Stop();
                        return Ok(());
                    }
                }

                if !had_packet {
                    thread::sleep(Duration::from_millis(10));
                }
            }

            let _ = audio_client.Stop();
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod platform {
    use std::sync::Arc;
    use super::SharedAudioBuffer;

    pub struct WasapiLoopbackHandle;

    impl WasapiLoopbackHandle {
        pub fn start(_buffer: Arc<SharedAudioBuffer>) -> Self {
            Self
        }

        pub fn stop(self) {}
    }
}

pub use platform::WasapiLoopbackHandle;

pub fn create_shared_audio_buffer() -> Arc<SharedAudioBuffer> {
    Arc::new(SharedAudioBuffer::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_48k_float32_stereo_accurately() {
        let mut raw = Vec::new();
        for sample in [0.5_f32, -0.5_f32, 1.0_f32, -1.0_f32] {
            raw.extend_from_slice(&sample.to_le_bytes());
        }
        let mut out = Vec::new();
        convert_and_resample_to_48k_stereo_i16(&raw, AudioSampleFormat::Float32, 2, 48_000, &mut out);
        assert_eq!(out.len(), 4);
        assert!((out[0] - 16384).abs() <= 1);
        assert!((out[1] + 16384).abs() <= 1);
        assert_eq!(out[2], 32767);
        assert_eq!(out[3], -32767);
    }

    #[test]
    fn resamples_44100_mono_int16_to_48k_stereo() {
        let mut raw = Vec::new();
        for _ in 0..441 {
            raw.extend_from_slice(&16_000_i16.to_le_bytes());
        }
        let mut out = Vec::new();
        convert_and_resample_to_48k_stereo_i16(&raw, AudioSampleFormat::Int16, 1, 44_100, &mut out);
        // 441 frames @ 44.1kHz -> 480 stereo frames (960 samples) @ 48kHz
        assert_eq!(out.len(), 960);
        // Mono duplicated to L and R
        assert_eq!(out[0], out[1]);
        assert!(out[0] > 15_000);
    }

    #[test]
    fn shared_audio_buffer_pads_silence_when_empty_and_preserves_order() {
        let buf = SharedAudioBuffer::new();
        buf.push_samples(&[100, -100, 200, -200]);

        let mut out = Vec::new();
        buf.drain_or_pad(4, &mut out);
        assert_eq!(out, vec![100, -100, 200, -200, 0, 0, 0, 0]);

        // Subsequent drain on empty buffer returns pure silence
        buf.drain_or_pad(2, &mut out);
        assert_eq!(out, vec![0, 0, 0, 0]);
    }

    #[test]
    fn silent_packet_frames_preserve_timeline_alignment_before_subsequent_audio() {
        assert_eq!(resampled_frame_count(441, 44_100), 480);
        assert_eq!(resampled_frame_count(480, 48_000), 480);

        let buf = SharedAudioBuffer::new();
        buf.push_silence_frames(2);
        buf.push_samples(&[1000, -1000]);

        let mut out = Vec::new();
        buf.drain_or_pad(3, &mut out);
        assert_eq!(out, vec![0, 0, 0, 0, 1000, -1000]);
    }
}
