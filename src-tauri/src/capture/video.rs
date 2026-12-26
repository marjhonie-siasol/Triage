use std::path::PathBuf;

use super::sources::ResolvedHandle;
use super::ResolutionPreset;

/// Configuration passed into the native Windows capture pipeline.
#[derive(Debug, Clone)]
pub struct PipelineConfig {
    pub target: ResolvedHandle,
    pub output_path: PathBuf,
    pub resolution: ResolutionPreset,
    pub frame_rate: u32,
    pub system_audio: bool,
}

/// Final summary returned when the capture pipeline stops and flushes cleanly.
#[derive(Debug)]
pub struct PipelineFinished {
    pub duration_ms: u64,
    pub thumbnail_png: Option<Vec<u8>>,
    pub error: Option<String>,
    pub finalize_error: Option<String>,
}

/// Computes exact encoded CFR duration in milliseconds for `frame_index` frames at `fps`.
pub const fn encoded_duration_ms(frame_index: u64, fps: u32) -> u64 {
    if frame_index == 0 || fps == 0 {
        return 0;
    }
    (frame_timestamp_hns(frame_index, fps) as u64) / 10_000
}

/// Computes exact 100-nanosecond Media Foundation timestamp for `frame_index` at `fps`,
/// avoiding cumulative floating-point or integer rounding drift.
pub const fn frame_timestamp_hns(frame_index: u64, fps: u32) -> i64 {
    if fps == 0 {
        return 0;
    }
    ((frame_index as u128 * 10_000_000u128) / (fps as u128)) as i64
}

/// Computes duration of one frame in 100-nanosecond Media Foundation units.
pub const fn frame_duration_hns(fps: u32) -> i64 {
    if fps == 0 {
        return 333_333;
    }
    (10_000_000u64 / fps as u64) as i64
}

/// Packs two `u32` values (e.g. width/height or numerator/denominator) into a `u64`
/// for Media Foundation `SetUINT64` attributes (`MFSetAttributeSize` / `MFSetAttributeRatio`).
pub const fn pack_u32_pair(high: u32, low: u32) -> u64 {
    ((high as u64) << 32) | (low as u64)
}

#[cfg(windows)]
mod platform {
    use std::fs;
    use std::path::Path;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{mpsc, Arc, Mutex};
    use std::thread::{self, JoinHandle};
    use std::time::{Duration, Instant};

    use tauri::{AppHandle, Emitter};
    use windows::core::{factory, IInspectable, Interface, Ref, PCWSTR};
    use windows::Foundation::TypedEventHandler;
    use windows::Graphics::Capture::{
        Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
    };
    use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
    use windows::Graphics::DirectX::DirectXPixelFormat;
    use windows::Graphics::SizeInt32;
    use windows::Win32::Foundation::{HMODULE, HWND, RECT, RPC_E_CHANGED_MODE, S_FALSE, S_OK};
    use windows::Win32::Graphics::Direct3D::{
        D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP, D3D_FEATURE_LEVEL_11_0,
        D3D_FEATURE_LEVEL_11_1,
    };
    use windows::Win32::Graphics::Direct3D11::{
        D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, ID3D11VideoContext,
        ID3D11VideoDevice, ID3D11VideoProcessor, ID3D11VideoProcessorEnumerator,
        ID3D11VideoProcessorOutputView, D3D11_BIND_RENDER_TARGET, D3D11_CPU_ACCESS_READ,
        D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ,
        D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT, D3D11_USAGE_STAGING,
        D3D11_VIDEO_COLOR, D3D11_VIDEO_COLOR_RGBA, D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
        D3D11_VIDEO_PROCESSOR_CONTENT_DESC, D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC,
        D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0, D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC,
        D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0, D3D11_VIDEO_PROCESSOR_STREAM,
        D3D11_VIDEO_USAGE_PLAYBACK_NORMAL, D3D11_VPIV_DIMENSION_TEXTURE2D,
        D3D11_VPOV_DIMENSION_TEXTURE2D,
    };
    use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
    use windows::Win32::Graphics::Dxgi::IDXGIDevice;
    use windows::Win32::Graphics::Gdi::HMONITOR;
    use windows::Win32::Media::MediaFoundation::{
        IMFAttributes, IMFMediaBuffer, IMFSample, IMFSinkWriter, MFAudioFormat_AAC,
        MFAudioFormat_PCM, MFCopyImage, MFCreateAttributes, MFCreateMediaType,
        MFCreateMemoryBuffer, MFCreateSample, MFCreateSinkWriterFromURL, MFMediaType_Audio,
        MFMediaType_Video, MFShutdown, MFStartup, MFVideoFormat_H264, MFVideoFormat_RGB32,
        MFVideoInterlace_Progressive, MFSTARTUP_NOSOCKET, MF_MT_ALL_SAMPLES_INDEPENDENT,
        MF_MT_AUDIO_AVG_BYTES_PER_SECOND, MF_MT_AUDIO_BITS_PER_SAMPLE,
        MF_MT_AUDIO_BLOCK_ALIGNMENT, MF_MT_AUDIO_NUM_CHANNELS, MF_MT_AUDIO_SAMPLES_PER_SECOND,
        MF_MT_AVG_BITRATE, MF_MT_DEFAULT_STRIDE, MF_MT_FRAME_RATE, MF_MT_FRAME_SIZE,
        MF_MT_INTERLACE_MODE, MF_MT_MAJOR_TYPE, MF_MT_PIXEL_ASPECT_RATIO, MF_MT_SUBTYPE,
        MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, MF_SINK_WRITER_DISABLE_THROTTLING, MF_VERSION,
    };
    use windows::Win32::System::WinRT::Direct3D11::{
        CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
    };
    use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
    use windows::Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED};

    use super::{
        encoded_duration_ms, frame_duration_hns, frame_timestamp_hns, pack_u32_pair,
        PipelineConfig, PipelineFinished,
    };
    use crate::capture::audio::{
        create_shared_audio_buffer, WasapiLoopbackHandle, AAC_BITRATE_BPS, OUTPUT_BITS_PER_SAMPLE,
        OUTPUT_CHANNELS, OUTPUT_SAMPLE_RATE,
    };
    use crate::capture::scaling::{compute_fit_rect, fill_opaque_black, FrameScaler};
    use crate::capture::sources::ResolvedHandle;
    use crate::capture::thumbnail::{encode_bgra_thumbnail_png, THUMBNAIL_MAX_WIDTH};
    use crate::capture::{MonotonicByteTracker, RecordingStatusPayload};

    const STATUS_EMIT_INTERVAL: Duration = Duration::from_millis(300);
    const MAX_SLEEP_SLICE: Duration = Duration::from_millis(15);

    /// RAII guard for WinRT + COM MTA initialization on the capture worker thread.
    struct WinRtGuard {
        should_uninit: bool,
    }

    impl WinRtGuard {
        fn init_mta() -> Result<Self, String> {
            match unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
                Ok(()) => Ok(Self {
                    should_uninit: true,
                }),
                Err(err) if err.code() == S_OK || err.code() == S_FALSE => Ok(Self {
                    should_uninit: true,
                }),
                Err(err) if err.code() == RPC_E_CHANGED_MODE => Ok(Self {
                    should_uninit: false,
                }),
                Err(err) => Err(format!("RoInitialize(MTA) failed: {err}")),
            }
        }
    }

    impl Drop for WinRtGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe { RoUninitialize() };
            }
        }
    }

    /// RAII guard for `MFStartup` / `MFShutdown`.
    struct MfGuard;

    impl MfGuard {
        fn startup() -> Result<Self, String> {
            unsafe { MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET) }
                .map_err(|e| format!("MFStartup failed: {e}"))?;
            Ok(Self)
        }
    }

    impl Drop for MfGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = MFShutdown();
            }
        }
    }

    /// Handle to a running native capture worker thread.
    pub struct CapturePipelineHandle {
        stop_flag: Arc<AtomicBool>,
        thread: Option<JoinHandle<PipelineFinished>>,
    }

    impl CapturePipelineHandle {
        pub fn stop(mut self) -> PipelineFinished {
            self.stop_flag.store(true, Ordering::Release);
            match self.thread.take() {
                Some(handle) => handle.join().unwrap_or(PipelineFinished {
                    duration_ms: 0,
                    thumbnail_png: None,
                    error: Some("Native capture thread panicked".to_string()),
                    finalize_error: Some("Native capture thread panicked before MP4 finalization".to_string()),
                }),
                None => PipelineFinished {
                    duration_ms: 0,
                    thumbnail_png: None,
                    error: None,
                    finalize_error: None,
                },
            }
        }
    }

    impl Drop for CapturePipelineHandle {
        fn drop(&mut self) {
            self.stop_flag.store(true, Ordering::Release);
            if let Some(handle) = self.thread.take() {
                let _ = handle.join();
            }
        }
    }

    /// Shared latest BGRA frame buffer swapped cleanly between WGC `FrameArrived`
    /// and the deadline-paced Media Foundation writer loop.
    struct SharedFrameSlot {
        pixels: Vec<u8>,
        has_frame: bool,
    }

    /// GPU-accelerated D3D11 Video Processor blitter (aspect-ratio-preserving letterbox/pillarbox
    /// scaling into a reusable output + staging texture pair).
    struct GpuBlitter {
        video_device: ID3D11VideoDevice,
        video_context: ID3D11VideoContext,
        enumerator: ID3D11VideoProcessorEnumerator,
        processor: ID3D11VideoProcessor,
        output_tex: ID3D11Texture2D,
        output_view: ID3D11VideoProcessorOutputView,
        staging_tex: ID3D11Texture2D,
        tex_dims: (u32, u32),
        dst_w: u32,
        dst_h: u32,
    }

    impl GpuBlitter {
        fn try_new(
            device: &ID3D11Device,
            context: &ID3D11DeviceContext,
            tex_w: u32,
            tex_h: u32,
            dst_w: u32,
            dst_h: u32,
        ) -> Option<Self> {
            let video_device: ID3D11VideoDevice = device.cast().ok()?;
            let video_context: ID3D11VideoContext = context.cast().ok()?;

            let output_desc = D3D11_TEXTURE2D_DESC {
                Width: dst_w,
                Height: dst_h,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_DEFAULT,
                BindFlags: D3D11_BIND_RENDER_TARGET.0 as u32,
                CPUAccessFlags: 0,
                MiscFlags: 0,
            };
            let mut output_tex = None;
            unsafe { device.CreateTexture2D(&output_desc, None, Some(&mut output_tex)) }.ok()?;
            let output_tex = output_tex?;

            let staging_desc = D3D11_TEXTURE2D_DESC {
                Width: dst_w,
                Height: dst_h,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                MiscFlags: 0,
            };
            let mut staging_tex = None;
            unsafe { device.CreateTexture2D(&staging_desc, None, Some(&mut staging_tex)) }.ok()?;
            let staging_tex = staging_tex?;

            let (enumerator, processor, output_view) =
                Self::create_processor_objects(&video_device, &output_tex, tex_w, tex_h, dst_w, dst_h)?;

            Some(Self {
                video_device,
                video_context,
                enumerator,
                processor,
                output_tex,
                output_view,
                staging_tex,
                tex_dims: (tex_w, tex_h),
                dst_w,
                dst_h,
            })
        }

        fn create_processor_objects(
            video_device: &ID3D11VideoDevice,
            output_tex: &ID3D11Texture2D,
            tex_w: u32,
            tex_h: u32,
            dst_w: u32,
            dst_h: u32,
        ) -> Option<(
            ID3D11VideoProcessorEnumerator,
            ID3D11VideoProcessor,
            ID3D11VideoProcessorOutputView,
        )> {
            let mut content_desc = D3D11_VIDEO_PROCESSOR_CONTENT_DESC::default();
            content_desc.InputFrameFormat = D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
            content_desc.InputWidth = tex_w.max(1);
            content_desc.InputHeight = tex_h.max(1);
            content_desc.OutputWidth = dst_w.max(1);
            content_desc.OutputHeight = dst_h.max(1);
            content_desc.Usage = D3D11_VIDEO_USAGE_PLAYBACK_NORMAL;

            let enumerator =
                unsafe { video_device.CreateVideoProcessorEnumerator(&content_desc) }.ok()?;
            let processor = unsafe { video_device.CreateVideoProcessor(&enumerator, 0) }.ok()?;

            let mut ov_desc = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC::default();
            ov_desc.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2D;
            ov_desc.Anonymous = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0::default();

            let mut output_view = None;
            unsafe {
                video_device.CreateVideoProcessorOutputView(
                    output_tex,
                    &enumerator,
                    &ov_desc,
                    Some(&mut output_view),
                )
            }
            .ok()?;

            Some((enumerator, processor, output_view?))
        }

        fn blit_to_bgra(
            &mut self,
            context: &ID3D11DeviceContext,
            src_tex: &ID3D11Texture2D,
            tex_w: u32,
            tex_h: u32,
            src_w: u32,
            src_h: u32,
            dst_buf: &mut [u8],
        ) -> Result<(), String> {
            // Size the video processor enumerator to the backing texture dimensions (`tex_w x tex_h`)
            // so drivers never reject CreateVideoProcessorInputView when `content_size < desc` during resize,
            // while still cropping the stream source rect to `(0, 0, src_w, src_h)`.
            if self.tex_dims != (tex_w, tex_h) {
                let Some((en, proc, ov)) = Self::create_processor_objects(
                    &self.video_device,
                    &self.output_tex,
                    tex_w,
                    tex_h,
                    self.dst_w,
                    self.dst_h,
                ) else {
                    return Err("Failed recreating GPU video processor for resized frame".to_string());
                };
                self.enumerator = en;
                self.processor = proc;
                self.output_view = ov;
                self.tex_dims = (tex_w, tex_h);
            }

            let mut iv_desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC::default();
            iv_desc.ViewDimension = D3D11_VPIV_DIMENSION_TEXTURE2D;
            iv_desc.Anonymous = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0::default();

            let mut input_view = None;
            unsafe {
                self.video_device.CreateVideoProcessorInputView(
                    src_tex,
                    &self.enumerator,
                    &iv_desc,
                    Some(&mut input_view),
                )
            }
            .map_err(|e| format!("CreateVideoProcessorInputView failed: {e}"))?;
            let input_view = input_view
                .ok_or_else(|| "CreateVideoProcessorInputView returned None".to_string())?;

            let fit = compute_fit_rect(src_w, src_h, self.dst_w, self.dst_h);
            let src_rect = RECT {
                left: 0,
                top: 0,
                right: src_w as i32,
                bottom: src_h as i32,
            };
            let dst_rect = RECT {
                left: fit.x as i32,
                top: fit.y as i32,
                right: (fit.x + fit.width) as i32,
                bottom: (fit.y + fit.height) as i32,
            };
            let target_rect = RECT {
                left: 0,
                top: 0,
                right: self.dst_w as i32,
                bottom: self.dst_h as i32,
            };
            let bg_color = D3D11_VIDEO_COLOR {
                Anonymous: windows::Win32::Graphics::Direct3D11::D3D11_VIDEO_COLOR_0 {
                    RGBA: D3D11_VIDEO_COLOR_RGBA {
                        R: 0.0,
                        G: 0.0,
                        B: 0.0,
                        A: 1.0,
                    },
                },
            };

            unsafe {
                self.video_context
                    .VideoProcessorSetOutputBackgroundColor(&self.processor, false, &bg_color);
                self.video_context.VideoProcessorSetOutputTargetRect(
                    &self.processor,
                    true,
                    Some(&target_rect),
                );
                self.video_context.VideoProcessorSetStreamSourceRect(
                    &self.processor,
                    0,
                    true,
                    Some(&src_rect),
                );
                self.video_context.VideoProcessorSetStreamDestRect(
                    &self.processor,
                    0,
                    true,
                    Some(&dst_rect),
                );
            }

            let mut streams = [D3D11_VIDEO_PROCESSOR_STREAM {
                Enable: true.into(),
                pInputSurface: std::mem::ManuallyDrop::new(Some(input_view)),
                ..Default::default()
            }];
            let blt_result = unsafe {
                self.video_context
                    .VideoProcessorBlt(&self.processor, &self.output_view, 0, &streams)
            };
            // Release input_view explicitly so it never retains the WGC pool texture.
            unsafe {
                std::mem::ManuallyDrop::drop(&mut streams[0].pInputSurface);
            }
            blt_result.map_err(|e| format!("VideoProcessorBlt failed: {e}"))?;

            unsafe {
                context.CopyResource(&self.staging_tex, &self.output_tex);
            }

            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            unsafe { context.Map(&self.staging_tex, 0, D3D11_MAP_READ, 0, Some(&mut mapped)) }
                .map_err(|e| format!("Map GPU staging texture failed: {e}"))?;

            let dst_stride = (self.dst_w as usize) * 4;
            let src_stride = mapped.RowPitch as usize;
            let src_ptr = mapped.pData as *const u8;
            if !src_ptr.is_null() && src_stride >= dst_stride {
                for row in 0..(self.dst_h as usize) {
                    unsafe {
                        let s = std::slice::from_raw_parts(src_ptr.add(row * src_stride), dst_stride);
                        let d_off = row * dst_stride;
                        dst_buf[d_off..d_off + dst_stride].copy_from_slice(s);
                    }
                }
            }
            unsafe {
                context.Unmap(&self.staging_tex, 0);
            }

            Ok(())
        }
    }

    /// CPU fallback blitter using a reusable D3D11 staging texture + `FrameScaler`.
    struct CpuBlitter {
        staging: Option<(u32, u32, ID3D11Texture2D)>,
        scaler: FrameScaler,
    }

    impl CpuBlitter {
        fn new(dst_w: u32, dst_h: u32) -> Self {
            Self {
                staging: None,
                scaler: FrameScaler::new(dst_w, dst_h),
            }
        }

        fn ensure_staging(
            &mut self,
            device: &ID3D11Device,
            tex_w: u32,
            tex_h: u32,
        ) -> Result<&ID3D11Texture2D, String> {
            let needs_create = match &self.staging {
                Some((w, h, _)) => *w != tex_w || *h != tex_h,
                None => true,
            };
            if needs_create {
                let desc = D3D11_TEXTURE2D_DESC {
                    Width: tex_w,
                    Height: tex_h,
                    MipLevels: 1,
                    ArraySize: 1,
                    Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    SampleDesc: DXGI_SAMPLE_DESC {
                        Count: 1,
                        Quality: 0,
                    },
                    Usage: D3D11_USAGE_STAGING,
                    BindFlags: 0,
                    CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                    MiscFlags: 0,
                };
                let mut tex = None;
                unsafe { device.CreateTexture2D(&desc, None, Some(&mut tex)) }
                    .map_err(|e| format!("CreateTexture2D staging failed: {e}"))?;
                let tex = tex.ok_or_else(|| "CreateTexture2D staging returned None".to_string())?;
                self.staging = Some((tex_w, tex_h, tex));
            }
            Ok(&self.staging.as_ref().expect("staging created").2)
        }

        fn blit_to_bgra(
            &mut self,
            device: &ID3D11Device,
            context: &ID3D11DeviceContext,
            src_tex: &ID3D11Texture2D,
            tex_w: u32,
            tex_h: u32,
            src_w: u32,
            src_h: u32,
            dst_buf: &mut [u8],
        ) -> Result<(), String> {
            // Size staging texture to full backing texture `(tex_w, tex_h)` so `CopyResource`
            // never silently no-ops when a shrinking window reports `content_size < desc`,
            // while scaling only the valid cropped region `(0, 0, src_w, src_h)`.
            let staging = self.ensure_staging(device, tex_w, tex_h)?.clone();
            unsafe {
                context.CopyResource(&staging, src_tex);
            }
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            unsafe { context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)) }
                .map_err(|e| format!("Map CPU staging texture failed: {e}"))?;

            let src_stride = mapped.RowPitch as usize;
            let total_bytes = src_stride.saturating_mul(tex_h as usize);
            let src_ptr = mapped.pData as *const u8;
            if !src_ptr.is_null() && total_bytes > 0 {
                let slice = unsafe { std::slice::from_raw_parts(src_ptr, total_bytes) };
                let scaled = self.scaler.scale_bgra(slice, src_w, src_h, src_stride);
                let copy_len = dst_buf.len().min(scaled.len());
                dst_buf[..copy_len].copy_from_slice(&scaled[..copy_len]);
            }
            unsafe {
                context.Unmap(&staging, 0);
            }
            Ok(())
        }
    }

    /// Serializes all D3D11 context operations inside WGC `FrameArrived`.
    struct FrameBlitterState {
        device: ID3D11Device,
        context: ID3D11DeviceContext,
        winrt_device: IDirect3DDevice,
        last_pool_size: SizeInt32,
        gpu: Option<GpuBlitter>,
        cpu: CpuBlitter,
        scratch_bgra: Vec<u8>,
    }

    // D3D11 interfaces here are exclusively accessed under a `Mutex` lock.
    unsafe impl Send for FrameBlitterState {}

    fn create_d3d11_device() -> Result<(ID3D11Device, ID3D11DeviceContext), String> {
        let levels = [D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0];
        let mut device = None;
        let mut context = None;

        // Hardware GPU first, WARP software fallback if no hardware adapter is available.
        let hw = unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                Some(&levels),
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
        };
        if hw.is_err() {
            device = None;
            context = None;
            unsafe {
                D3D11CreateDevice(
                    None,
                    D3D_DRIVER_TYPE_WARP,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    Some(&levels),
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                )
            }
            .map_err(|e| format!("D3D11CreateDevice failed (hardware and WARP): {e}"))?;
        }

        let device = device.ok_or_else(|| "D3D11CreateDevice returned no device".to_string())?;
        let context = context.ok_or_else(|| "D3D11CreateDevice returned no context".to_string())?;
        Ok((device, context))
    }

    fn create_winrt_d3d_device(device: &ID3D11Device) -> Result<IDirect3DDevice, String> {
        let dxgi_device: IDXGIDevice = device
            .cast()
            .map_err(|e| format!("Failed casting ID3D11Device to IDXGIDevice: {e}"))?;
        let inspectable = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi_device) }
            .map_err(|e| format!("CreateDirect3D11DeviceFromDXGIDevice failed: {e}"))?;
        inspectable
            .cast::<IDirect3DDevice>()
            .map_err(|e| format!("Failed casting IInspectable to IDirect3DDevice: {e}"))
    }

    fn create_capture_item(target: ResolvedHandle) -> Result<GraphicsCaptureItem, String> {
        let interop: IGraphicsCaptureItemInterop =
            factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().map_err(|e| {
                format!("Failed getting IGraphicsCaptureItemInterop activation factory: {e}")
            })?;
        match target {
            ResolvedHandle::Monitor(raw) => unsafe {
                interop
                    .CreateForMonitor::<GraphicsCaptureItem>(HMONITOR(raw as *mut _))
                    .map_err(|e| format!("CreateForMonitor failed: {e}"))
            },
            ResolvedHandle::Window(raw) => unsafe {
                interop
                    .CreateForWindow::<GraphicsCaptureItem>(HWND(raw as *mut _))
                    .map_err(|e| format!("CreateForWindow failed: {e}"))
            },
        }
    }

    struct SinkWriterBundle {
        writer: IMFSinkWriter,
        video_stream_idx: u32,
        audio_stream_idx: Option<u32>,
    }

    fn build_sink_writer_once(
        output_path: &Path,
        width: u32,
        height: u32,
        fps: u32,
        video_bitrate: u32,
        include_audio: bool,
        enable_hw_transforms: bool,
    ) -> Result<SinkWriterBundle, String> {
        let wide_path: Vec<u16> = output_path
            .as_os_str()
            .to_string_lossy()
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();

        let mut attrs: Option<IMFAttributes> = None;
        unsafe { MFCreateAttributes(&mut attrs, 2) }
            .map_err(|e| format!("MFCreateAttributes failed: {e}"))?;
        let attrs = attrs.ok_or_else(|| "MFCreateAttributes returned None".to_string())?;

        unsafe {
            attrs
                .SetUINT32(
                    &MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS,
                    if enable_hw_transforms { 1 } else { 0 },
                )
                .map_err(|e| format!("SetUINT32(HARDWARE_TRANSFORMS) failed: {e}"))?;
            attrs
                .SetUINT32(&MF_SINK_WRITER_DISABLE_THROTTLING, 1)
                .map_err(|e| format!("SetUINT32(DISABLE_THROTTLING) failed: {e}"))?;
        }

        let writer = unsafe {
            MFCreateSinkWriterFromURL(PCWSTR(wide_path.as_ptr()), None, Some(&attrs))
        }
        .map_err(|e| format!("MFCreateSinkWriterFromURL failed: {e}"))?;

        // Configure H.264 output video stream at exact target resolution & FPS.
        let video_out = unsafe { MFCreateMediaType() }
            .map_err(|e| format!("MFCreateMediaType(video_out) failed: {e}"))?;
        unsafe {
            video_out
                .SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)
                .map_err(|e| format!("video_out major type: {e}"))?;
            video_out
                .SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)
                .map_err(|e| format!("video_out H264 subtype: {e}"))?;
            video_out
                .SetUINT32(&MF_MT_AVG_BITRATE, video_bitrate)
                .map_err(|e| format!("video_out bitrate: {e}"))?;
            video_out
                .SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)
                .map_err(|e| format!("video_out interlace: {e}"))?;
            video_out
                .SetUINT64(&MF_MT_FRAME_SIZE, pack_u32_pair(width, height))
                .map_err(|e| format!("video_out frame size: {e}"))?;
            video_out
                .SetUINT64(&MF_MT_FRAME_RATE, pack_u32_pair(fps, 1))
                .map_err(|e| format!("video_out frame rate: {e}"))?;
            video_out
                .SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack_u32_pair(1, 1))
                .map_err(|e| format!("video_out PAR: {e}"))?;
        }
        let video_stream_idx = unsafe { writer.AddStream(&video_out) }
            .map_err(|e| format!("AddStream(H264) failed: {e}"))?;

        // Configure top-down RGB32 (BGRA) input video media type.
        let video_in = unsafe { MFCreateMediaType() }
            .map_err(|e| format!("MFCreateMediaType(video_in) failed: {e}"))?;
        unsafe {
            video_in
                .SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)
                .map_err(|e| format!("video_in major type: {e}"))?;
            video_in
                .SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32)
                .map_err(|e| format!("video_in RGB32 subtype: {e}"))?;
            video_in
                .SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)
                .map_err(|e| format!("video_in interlace: {e}"))?;
            video_in
                .SetUINT64(&MF_MT_FRAME_SIZE, pack_u32_pair(width, height))
                .map_err(|e| format!("video_in frame size: {e}"))?;
            video_in
                .SetUINT64(&MF_MT_FRAME_RATE, pack_u32_pair(fps, 1))
                .map_err(|e| format!("video_in frame rate: {e}"))?;
            video_in
                .SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack_u32_pair(1, 1))
                .map_err(|e| format!("video_in PAR: {e}"))?;
            video_in
                .SetUINT32(&MF_MT_DEFAULT_STRIDE, width.saturating_mul(4))
                .map_err(|e| format!("video_in stride: {e}"))?;
            video_in
                .SetUINT32(&MF_MT_ALL_SAMPLES_INDEPENDENT, 1)
                .map_err(|e| format!("video_in independent: {e}"))?;
        }
        unsafe { writer.SetInputMediaType(video_stream_idx, &video_in, None) }
            .map_err(|e| format!("SetInputMediaType(RGB32) failed: {e}"))?;

        // Optional AAC audio stream (48kHz stereo 16-bit PCM input).
        let audio_stream_idx = if include_audio {
            let audio_out = unsafe { MFCreateMediaType() }
                .map_err(|e| format!("MFCreateMediaType(audio_out) failed: {e}"))?;
            let block_align = (OUTPUT_CHANNELS * (OUTPUT_BITS_PER_SAMPLE / 8)) as u32;
            let pcm_avg_bytes = OUTPUT_SAMPLE_RATE * block_align;
            unsafe {
                audio_out
                    .SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)
                    .map_err(|e| format!("audio_out major: {e}"))?;
                audio_out
                    .SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_AAC)
                    .map_err(|e| format!("audio_out AAC: {e}"))?;
                audio_out
                    .SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, OUTPUT_BITS_PER_SAMPLE as u32)
                    .map_err(|e| format!("audio_out bits: {e}"))?;
                audio_out
                    .SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, OUTPUT_SAMPLE_RATE)
                    .map_err(|e| format!("audio_out sample rate: {e}"))?;
                audio_out
                    .SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, OUTPUT_CHANNELS as u32)
                    .map_err(|e| format!("audio_out channels: {e}"))?;
                audio_out
                    .SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, AAC_BITRATE_BPS / 8)
                    .map_err(|e| format!("audio_out bitrate: {e}"))?;
            }
            let stream_idx = unsafe { writer.AddStream(&audio_out) }
                .map_err(|e| format!("AddStream(AAC) failed: {e}"))?;

            let audio_in = unsafe { MFCreateMediaType() }
                .map_err(|e| format!("MFCreateMediaType(audio_in) failed: {e}"))?;
            unsafe {
                audio_in
                    .SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)
                    .map_err(|e| format!("audio_in major: {e}"))?;
                audio_in
                    .SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_PCM)
                    .map_err(|e| format!("audio_in PCM: {e}"))?;
                audio_in
                    .SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, OUTPUT_BITS_PER_SAMPLE as u32)
                    .map_err(|e| format!("audio_in bits: {e}"))?;
                audio_in
                    .SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, OUTPUT_SAMPLE_RATE)
                    .map_err(|e| format!("audio_in sample rate: {e}"))?;
                audio_in
                    .SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, OUTPUT_CHANNELS as u32)
                    .map_err(|e| format!("audio_in channels: {e}"))?;
                audio_in
                    .SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, block_align)
                    .map_err(|e| format!("audio_in block align: {e}"))?;
                audio_in
                    .SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, pcm_avg_bytes)
                    .map_err(|e| format!("audio_in avg bytes: {e}"))?;
                audio_in
                    .SetUINT32(&MF_MT_ALL_SAMPLES_INDEPENDENT, 1)
                    .map_err(|e| format!("audio_in independent: {e}"))?;
            }
            unsafe { writer.SetInputMediaType(stream_idx, &audio_in, None) }
                .map_err(|e| format!("SetInputMediaType(PCM) failed: {e}"))?;

            Some(stream_idx)
        } else {
            None
        };

        unsafe { writer.BeginWriting() }
            .map_err(|e| format!("IMFSinkWriter::BeginWriting failed: {e}"))?;

        Ok(SinkWriterBundle {
            writer,
            video_stream_idx,
            audio_stream_idx,
        })
    }

    /// Creates a Media Foundation `IMFSinkWriter` with GPU hardware transforms enabled first
    /// (`MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS = TRUE`), retrying automatically with software
    /// CPU H.264 encoding (`FALSE`) if hardware sink setup fails.
    fn create_sink_writer_with_fallback(
        output_path: &Path,
        width: u32,
        height: u32,
        fps: u32,
        video_bitrate: u32,
        include_audio: bool,
    ) -> Result<SinkWriterBundle, String> {
        match build_sink_writer_once(
            output_path,
            width,
            height,
            fps,
            video_bitrate,
            include_audio,
            true,
        ) {
            Ok(bundle) => Ok(bundle),
            Err(hw_err) => {
                // Remove any partial output created during the failed hardware attempt before retrying.
                let _ = fs::remove_file(output_path);
                build_sink_writer_once(
                    output_path,
                    width,
                    height,
                    fps,
                    video_bitrate,
                    include_audio,
                    false,
                )
                .map_err(|sw_err| {
                    format!(
                        "Failed initializing Media Foundation H.264 encoder (hardware: {hw_err}; software fallback: {sw_err})"
                    )
                })
            }
        }
    }

    fn write_video_sample(
        writer: &IMFSinkWriter,
        stream_idx: u32,
        bgra: &[u8],
        width: u32,
        height: u32,
        timestamp_hns: i64,
        duration_hns: i64,
    ) -> Result<(), String> {
        let row_bytes = (width as usize) * 4;
        let total_bytes = row_bytes * (height as usize);
        let buffer: IMFMediaBuffer = unsafe { MFCreateMemoryBuffer(total_bytes as u32) }
            .map_err(|e| format!("MFCreateMemoryBuffer(video) failed: {e}"))?;

        let mut dst_ptr: *mut u8 = std::ptr::null_mut();
        unsafe { buffer.Lock(&mut dst_ptr, None, None) }
            .map_err(|e| format!("IMFMediaBuffer::Lock(video) failed: {e}"))?;

        let copy_res = unsafe {
            MFCopyImage(
                dst_ptr,
                row_bytes as i32,
                bgra.as_ptr(),
                row_bytes as i32,
                row_bytes as u32,
                height,
            )
        };
        let unlock_res = unsafe { buffer.Unlock() };
        copy_res.map_err(|e| format!("MFCopyImage failed: {e}"))?;
        unlock_res.map_err(|e| format!("IMFMediaBuffer::Unlock(video) failed: {e}"))?;

        unsafe { buffer.SetCurrentLength(total_bytes as u32) }
            .map_err(|e| format!("SetCurrentLength(video) failed: {e}"))?;

        let sample: IMFSample = unsafe { MFCreateSample() }
            .map_err(|e| format!("MFCreateSample(video) failed: {e}"))?;
        unsafe {
            sample
                .AddBuffer(&buffer)
                .map_err(|e| format!("AddBuffer(video) failed: {e}"))?;
            sample
                .SetSampleTime(timestamp_hns)
                .map_err(|e| format!("SetSampleTime(video) failed: {e}"))?;
            sample
                .SetSampleDuration(duration_hns)
                .map_err(|e| format!("SetSampleDuration(video) failed: {e}"))?;
            writer
                .WriteSample(stream_idx, &sample)
                .map_err(|e| format!("WriteSample(video) failed: {e}"))?;
        }
        Ok(())
    }

    fn write_audio_sample(
        writer: &IMFSinkWriter,
        stream_idx: u32,
        pcm_i16: &[i16],
        timestamp_hns: i64,
        duration_hns: i64,
    ) -> Result<(), String> {
        let byte_len = pcm_i16.len() * std::mem::size_of::<i16>();
        if byte_len == 0 {
            return Ok(());
        }
        let buffer: IMFMediaBuffer = unsafe { MFCreateMemoryBuffer(byte_len as u32) }
            .map_err(|e| format!("MFCreateMemoryBuffer(audio) failed: {e}"))?;

        let mut dst_ptr: *mut u8 = std::ptr::null_mut();
        unsafe { buffer.Lock(&mut dst_ptr, None, None) }
            .map_err(|e| format!("IMFMediaBuffer::Lock(audio) failed: {e}"))?;
        unsafe {
            std::ptr::copy_nonoverlapping(pcm_i16.as_ptr() as *const u8, dst_ptr, byte_len);
        }
        unsafe { buffer.Unlock() }
            .map_err(|e| format!("IMFMediaBuffer::Unlock(audio) failed: {e}"))?;
        unsafe { buffer.SetCurrentLength(byte_len as u32) }
            .map_err(|e| format!("SetCurrentLength(audio) failed: {e}"))?;

        let sample: IMFSample = unsafe { MFCreateSample() }
            .map_err(|e| format!("MFCreateSample(audio) failed: {e}"))?;
        unsafe {
            sample
                .AddBuffer(&buffer)
                .map_err(|e| format!("AddBuffer(audio) failed: {e}"))?;
            sample
                .SetSampleTime(timestamp_hns)
                .map_err(|e| format!("SetSampleTime(audio) failed: {e}"))?;
            sample
                .SetSampleDuration(duration_hns)
                .map_err(|e| format!("SetSampleDuration(audio) failed: {e}"))?;
            writer
                .WriteSample(stream_idx, &sample)
                .map_err(|e| format!("WriteSample(audio) failed: {e}"))?;
        }
        Ok(())
    }

    pub fn start_capture_pipeline(
        app: AppHandle,
        config: PipelineConfig,
    ) -> Result<CapturePipelineHandle, String> {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let worker_stop = Arc::clone(&stop_flag);
        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), String>>(1);

        let thread = thread::Builder::new()
            .name("triage-native-capture".to_string())
            .spawn(move || run_capture_worker(app, config, worker_stop, ready_tx))
            .map_err(|e| format!("Failed spawning native capture thread: {e}"))?;

        match ready_rx.recv() {
            Ok(Ok(())) => Ok(CapturePipelineHandle {
                stop_flag,
                thread: Some(thread),
            }),
            Ok(Err(err)) => {
                let _ = thread.join();
                Err(err)
            }
            Err(_) => {
                let _ = thread.join();
                Err("Native capture thread exited unexpectedly during startup".to_string())
            }
        }
    }

    fn startup_failure(
        ready_tx: &mpsc::SyncSender<Result<(), String>>,
        err: String,
    ) -> PipelineFinished {
        let _ = ready_tx.send(Err(err.clone()));
        PipelineFinished {
            duration_ms: 0,
            thumbnail_png: None,
            error: Some(err),
            finalize_error: None,
        }
    }

    fn run_capture_worker(
        app: AppHandle,
        config: PipelineConfig,
        stop_flag: Arc<AtomicBool>,
        ready_tx: mpsc::SyncSender<Result<(), String>>,
    ) -> PipelineFinished {
        let _winrt_guard = match WinRtGuard::init_mta() {
            Ok(g) => g,
            Err(e) => return startup_failure(&ready_tx, e),
        };
        let _mf_guard = match MfGuard::startup() {
            Ok(g) => g,
            Err(e) => return startup_failure(&ready_tx, e),
        };

        let (dst_w, dst_h) = config.resolution.dimensions();
        let fps = config.frame_rate;
        let bitrate = config.resolution.bitrate_bps();

        let (d3d_device, d3d_context) = match create_d3d11_device() {
            Ok(pair) => pair,
            Err(e) => return startup_failure(&ready_tx, e),
        };
        let winrt_device = match create_winrt_d3d_device(&d3d_device) {
            Ok(d) => d,
            Err(e) => return startup_failure(&ready_tx, e),
        };
        let capture_item = match create_capture_item(config.target) {
            Ok(item) => item,
            Err(e) => return startup_failure(&ready_tx, e),
        };
        let item_size = match capture_item.Size() {
            Ok(sz) if sz.Width > 0 && sz.Height > 0 => sz,
            Ok(_) => {
                return startup_failure(
                    &ready_tx,
                    "Selected capture source has zero dimensions".to_string(),
                );
            }
            Err(err) => {
                return startup_failure(
                    &ready_tx,
                    format!("Failed querying capture item size: {err}"),
                );
            }
        };

        let frame_pool = match Direct3D11CaptureFramePool::CreateFreeThreaded(
            &winrt_device,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            2,
            item_size,
        ) {
            Ok(pool) => pool,
            Err(err) => {
                return startup_failure(
                    &ready_tx,
                    format!("Direct3D11CaptureFramePool::CreateFreeThreaded failed: {err}"),
                );
            }
        };

        let session: GraphicsCaptureSession = match frame_pool.CreateCaptureSession(&capture_item) {
            Ok(s) => s,
            Err(err) => {
                let _ = frame_pool.Close();
                return startup_failure(&ready_tx, format!("CreateCaptureSession failed: {err}"));
            }
        };
        // Best-effort disable yellow WGC border (gracefully ignored on older Win10 builds).
        let _ = session.SetIsBorderRequired(false);

        let sink_bundle = match create_sink_writer_with_fallback(
            &config.output_path,
            dst_w,
            dst_h,
            fps,
            bitrate,
            config.system_audio,
        ) {
            Ok(b) => b,
            Err(e) => {
                let _ = session.Close();
                let _ = frame_pool.Close();
                return startup_failure(&ready_tx, e);
            }
        };

        let frame_byte_len = (dst_w as usize) * (dst_h as usize) * 4;
        let mut initial_bgra = vec![0u8; frame_byte_len];
        fill_opaque_black(&mut initial_bgra);

        let shared_slot = Arc::new(Mutex::new(SharedFrameSlot {
            pixels: initial_bgra,
            has_frame: false,
        }));

        let gpu_blitter = GpuBlitter::try_new(
            &d3d_device,
            &d3d_context,
            item_size.Width as u32,
            item_size.Height as u32,
            dst_w,
            dst_h,
        );
        let blitter_state = Arc::new(Mutex::new(FrameBlitterState {
            device: d3d_device,
            context: d3d_context,
            winrt_device,
            last_pool_size: item_size,
            gpu: gpu_blitter,
            cpu: CpuBlitter::new(dst_w, dst_h),
            scratch_bgra: vec![0u8; frame_byte_len],
        }));

        // Wire WGC FrameArrived callback on the free-threaded pool.
        let cb_slot = Arc::clone(&shared_slot);
        let cb_blitter = Arc::clone(&blitter_state);
        let cb_stop = Arc::clone(&stop_flag);
        let frame_arrived_token = match frame_pool.FrameArrived(&TypedEventHandler::<
            Direct3D11CaptureFramePool,
            IInspectable,
        >::new(
            move |pool: Ref<'_, Direct3D11CaptureFramePool>, _| {
                if cb_stop.load(Ordering::Acquire) {
                    return Ok(());
                }
                let Some(pool) = pool.as_ref() else {
                    return Ok(());
                };
                let Ok(frame) = pool.TryGetNextFrame() else {
                    return Ok(());
                };
                let content_size = frame.ContentSize().unwrap_or(SizeInt32 {
                    Width: 0,
                    Height: 0,
                });
                let surface = match frame.Surface() {
                    Ok(s) => s,
                    Err(_) => {
                        let _ = frame.Close();
                        return Ok(());
                    }
                };

                if let Ok(mut st) = cb_blitter.lock() {
                    if content_size.Width > 0
                        && content_size.Height > 0
                        && (content_size.Width != st.last_pool_size.Width
                            || content_size.Height != st.last_pool_size.Height)
                    {
                        if pool
                            .Recreate(
                                &st.winrt_device,
                                DirectXPixelFormat::B8G8R8A8UIntNormalized,
                                2,
                                content_size,
                            )
                            .is_ok()
                        {
                            st.last_pool_size = content_size;
                        }
                    }

                    if let Ok(access) = surface.cast::<IDirect3DDxgiInterfaceAccess>() {
                        if let Ok(src_tex) = unsafe { access.GetInterface::<ID3D11Texture2D>() } {
                            let mut desc = D3D11_TEXTURE2D_DESC::default();
                            unsafe { src_tex.GetDesc(&mut desc) };
                            let tex_w = desc.Width;
                            let tex_h = desc.Height;
                            let src_w = if content_size.Width > 0 {
                                (content_size.Width as u32).min(tex_w)
                            } else {
                                tex_w
                            };
                            let src_h = if content_size.Height > 0 {
                                (content_size.Height as u32).min(tex_h)
                            } else {
                                tex_h
                            };

                            if tex_w > 0 && tex_h > 0 && src_w > 0 && src_h > 0 {
                                let FrameBlitterState {
                                    device,
                                    context,
                                    gpu,
                                    cpu,
                                    scratch_bgra,
                                    ..
                                } = &mut *st;

                                let mut blitted = false;
                                if let Some(gpu_b) = gpu.as_mut() {
                                    if gpu_b
                                        .blit_to_bgra(
                                            context,
                                            &src_tex,
                                            tex_w,
                                            tex_h,
                                            src_w,
                                            src_h,
                                            scratch_bgra,
                                        )
                                        .is_ok()
                                    {
                                        blitted = true;
                                    } else {
                                        // Drop failing GPU blitter and fall back cleanly to CPU scaler.
                                        *gpu = None;
                                    }
                                }
                                if !blitted {
                                    if cpu
                                        .blit_to_bgra(
                                            device,
                                            context,
                                            &src_tex,
                                            tex_w,
                                            tex_h,
                                            src_w,
                                            src_h,
                                            scratch_bgra,
                                        )
                                        .is_ok()
                                    {
                                        blitted = true;
                                    }
                                }
                                if blitted {
                                    if let Ok(mut slot) = cb_slot.lock() {
                                        std::mem::swap(&mut slot.pixels, scratch_bgra);
                                        slot.has_frame = true;
                                    }
                                }
                            }
                        }
                    }
                }

                let _ = frame.Close();
                Ok(())
            },
        )) {
            Ok(tok) => tok,
            Err(err) => {
                let _ = session.Close();
                let _ = frame_pool.Close();
                return startup_failure(&ready_tx, format!("Failed subscribing to FrameArrived: {err}"));
            }
        };

        // Stop cleanly if the captured window closes mid-recording.
        let closed_stop = Arc::clone(&stop_flag);
        let closed_app = app.clone();
        let closed_token = capture_item
            .Closed(&TypedEventHandler::<GraphicsCaptureItem, IInspectable>::new(
                move |_, _| {
                    closed_stop.store(true, Ordering::Release);
                    let _ = closed_app.emit("triage://stop-recording", ());
                    Ok(())
                },
            ))
            .ok();

        if let Err(err) = session.StartCapture() {
            let _ = frame_pool.RemoveFrameArrived(frame_arrived_token);
            if let Some(tok) = closed_token {
                let _ = capture_item.RemoveClosed(tok);
            }
            let _ = session.Close();
            let _ = frame_pool.Close();
            return startup_failure(
                &ready_tx,
                format!("GraphicsCaptureSession::StartCapture failed: {err}"),
            );
        }

        // Signal successful startup to the Tauri command caller.
        let _ = ready_tx.send(Ok(()));

        // Give WGC a short bounded moment (up to 400ms) for the very first frame to land
        // so the initial frame & thumbnail are real screen content rather than blank black.
        let first_frame_deadline = Instant::now() + Duration::from_millis(400);
        while !stop_flag.load(Ordering::Acquire) && Instant::now() < first_frame_deadline {
            let ready = shared_slot
                .lock()
                .map(|s| s.has_frame)
                .unwrap_or(false);
            if ready {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }

        // Start optional WASAPI loopback right when the encoded timeline starts (t=0) so
        // audio never pre-buffers up to 400ms of startup offset ahead of video frame 0.
        let audio_buffer = if sink_bundle.audio_stream_idx.is_some() {
            Some(create_shared_audio_buffer())
        } else {
            None
        };
        let audio_handle = if !stop_flag.load(Ordering::Acquire) {
            audio_buffer
                .as_ref()
                .map(|buf| WasapiLoopbackHandle::start(Arc::clone(buf)))
        } else {
            None
        };

        let start_instant = Instant::now();
        let frame_dur_hns = frame_duration_hns(fps);
        let mut frame_index: u64 = 0;
        let mut audio_frames_written: u64 = 0;
        let mut local_bgra = vec![0u8; frame_byte_len];
        fill_opaque_black(&mut local_bgra);
        let mut pcm_scratch: Vec<i16> = Vec::with_capacity(4096);
        let mut thumbnail_png: Option<Vec<u8>> = None;
        let mut byte_tracker = MonotonicByteTracker::default();
        let mut last_status_emit = Instant::now();
        let mut runtime_error: Option<String> = None;

        while !stop_flag.load(Ordering::Acquire) {
            let target_ts_hns = frame_timestamp_hns(frame_index, fps);
            let target_elapsed = Duration::from_nanos((target_ts_hns as u64).saturating_mul(100));

            // Deadline-paced sleep with bounded slices (ZERO busy-wait spin loops).
            loop {
                if stop_flag.load(Ordering::Acquire) {
                    break;
                }
                let elapsed = start_instant.elapsed();
                if elapsed >= target_elapsed {
                    break;
                }
                let remaining = target_elapsed - elapsed;
                thread::sleep(remaining.min(MAX_SLEEP_SLICE));
            }
            if stop_flag.load(Ordering::Acquire) {
                break;
            }

            // Copy latest captured frame (reusing previous frame if static screen).
            let has_real_frame = {
                if let Ok(slot) = shared_slot.lock() {
                    local_bgra.copy_from_slice(&slot.pixels);
                    slot.has_frame
                } else {
                    false
                }
            };

            if thumbnail_png.is_none() && has_real_frame {
                if let Ok(png_bytes) =
                    encode_bgra_thumbnail_png(&local_bgra, dst_w, dst_h, THUMBNAIL_MAX_WIDTH)
                {
                    thumbnail_png = Some(png_bytes);
                }
            }

            if let Err(err) = write_video_sample(
                &sink_bundle.writer,
                sink_bundle.video_stream_idx,
                &local_bgra,
                dst_w,
                dst_h,
                target_ts_hns,
                frame_dur_hns,
            ) {
                runtime_error = Some(err);
                break;
            }
            frame_index = frame_index.saturating_add(1);

            // Pace audio stream alongside video so timestamps stay locked and silent desktops
            // never stall the MP4 muxer.
            if let (Some(audio_idx), Some(ref abuf)) = (sink_bundle.audio_stream_idx, &audio_buffer)
            {
                let next_video_ts_hns = frame_timestamp_hns(frame_index, fps);
                let target_audio_frames = ((next_video_ts_hns as u128)
                    .saturating_mul(OUTPUT_SAMPLE_RATE as u128)
                    / 10_000_000u128) as u64;
                if target_audio_frames > audio_frames_written {
                    let delta = (target_audio_frames - audio_frames_written) as usize;
                    abuf.drain_or_pad(delta, &mut pcm_scratch);
                    let audio_ts_hns = ((audio_frames_written as u128)
                        .saturating_mul(10_000_000u128)
                        / (OUTPUT_SAMPLE_RATE as u128)) as i64;
                    let audio_dur_hns = ((delta as u128).saturating_mul(10_000_000u128)
                        / (OUTPUT_SAMPLE_RATE as u128)) as i64;
                    if let Err(err) = write_audio_sample(
                        &sink_bundle.writer,
                        audio_idx,
                        &pcm_scratch,
                        audio_ts_hns,
                        audio_dur_hns,
                    ) {
                        runtime_error = Some(err);
                        break;
                    }
                    audio_frames_written = target_audio_frames;
                }
            }

            if last_status_emit.elapsed() >= STATUS_EMIT_INTERVAL {
                let raw_bytes = fs::metadata(&config.output_path)
                    .map(|m| m.len())
                    .unwrap_or(0);
                let monotonic_bytes = byte_tracker.update(raw_bytes);
                let payload = RecordingStatusPayload {
                    elapsed_ms: start_instant.elapsed().as_millis() as u64,
                    bytes_written: monotonic_bytes,
                    resolution: config.resolution.as_str().to_string(),
                    frame_rate: fps,
                    active: true,
                };
                let _ = app.emit("triage://recording-status", payload);
                last_status_emit = Instant::now();
            }
        }

        // Capture a fallback thumbnail even if screen was static/early capture hadn't run yet.
        if thumbnail_png.is_none() && frame_index > 0 {
            if let Ok(png_bytes) =
                encode_bgra_thumbnail_png(&local_bgra, dst_w, dst_h, THUMBNAIL_MAX_WIDTH)
            {
                thumbnail_png = Some(png_bytes);
            }
        }

        // Strict teardown order (zero leaked WGC, D3D11, WASAPI, MF, or COM handles):
        // 1. Revoke WGC event callbacks and close session & frame pool.
        let _ = frame_pool.RemoveFrameArrived(frame_arrived_token);
        if let Some(tok) = closed_token {
            let _ = capture_item.RemoveClosed(tok);
        }
        let _ = session.Close();
        let _ = frame_pool.Close();
        drop(session);
        drop(frame_pool);
        drop(capture_item);
        drop(blitter_state);

        // 2. Stop and join WASAPI loopback capture thread.
        if let Some(handle) = audio_handle {
            handle.stop();
        }

        // 3. Finalize Media Foundation sink writer so the MP4 moov atom is flushed to disk.
        // Compute duration from the encoded CFR frame timeline so EditorView matches the actual MP4.
        let duration_ms = encoded_duration_ms(frame_index, fps);
        let mut finalize_error: Option<String> = None;
        if frame_index > 0 {
            if let Err(err) = unsafe { sink_bundle.writer.Finalize() } {
                let msg = format!("IMFSinkWriter::Finalize failed: {err}");
                finalize_error = Some(msg.clone());
                if runtime_error.is_none() {
                    runtime_error = Some(msg);
                }
            }
        } else {
            finalize_error = Some(runtime_error.clone().unwrap_or_else(|| {
                "No video frames were recorded (0 frames written). Please try recording again."
                    .to_string()
            }));
        }
        drop(sink_bundle);

        // If an unexpected runtime encoder error aborted the loop before Stop was pressed,
        // notify the UI so overlays and session teardown run immediately.
        if runtime_error.is_some() && !stop_flag.load(Ordering::Acquire) {
            let _ = app.emit("triage://stop-recording", ());
        }

        // 4. `_mf_guard` (`MFShutdown`) and `_winrt_guard` (`RoUninitialize`) drop automatically here.
        PipelineFinished {
            duration_ms,
            thumbnail_png,
            error: runtime_error,
            finalize_error,
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn media_foundation_encodes_valid_h264_aac_mp4_on_windows() {
            let _winrt = WinRtGuard::init_mta().expect("WinRT init");
            let _mf = MfGuard::startup().expect("MFStartup");

            let out_path = std::env::temp_dir().join(format!(
                "triage_mf_smoke_{}.mp4",
                std::process::id()
            ));
            let _ = fs::remove_file(&out_path);

            let width = 320u32;
            let height = 180u32;
            let fps = 30u32;
            let bundle = create_sink_writer_with_fallback(
                &out_path,
                width,
                height,
                fps,
                1_000_000,
                true,
            )
            .expect("create Media Foundation sink writer");

            let mut frame = vec![0u8; (width * height * 4) as usize];
            for px in frame.chunks_exact_mut(4) {
                px.copy_from_slice(&[0x68, 0x65, 0xFF, 0xFF]);
            }
            let dur_hns = frame_duration_hns(fps);
            let silence = vec![0i16; 1600 * 2]; // 1/30s @ 48kHz stereo

            for idx in 0..6u64 {
                let ts = frame_timestamp_hns(idx, fps);
                write_video_sample(
                    &bundle.writer,
                    bundle.video_stream_idx,
                    &frame,
                    width,
                    height,
                    ts,
                    dur_hns,
                )
                .expect("write video frame");
                if let Some(aidx) = bundle.audio_stream_idx {
                    write_audio_sample(&bundle.writer, aidx, &silence, ts, dur_hns)
                        .expect("write audio frame");
                }
            }

            unsafe { bundle.writer.Finalize() }.expect("finalize MP4");
            drop(bundle);

            let bytes = fs::read(&out_path).expect("read encoded MP4");
            let _ = fs::remove_file(&out_path);
            assert!(bytes.len() > 256, "expected non-empty MP4 file");
            assert_eq!(&bytes[4..8], b"ftyp", "expected ISO BMFF MP4 ftyp header");
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use tauri::AppHandle;

    use super::{PipelineConfig, PipelineFinished};

    pub struct CapturePipelineHandle;

    impl CapturePipelineHandle {
        pub fn stop(self) -> PipelineFinished {
            PipelineFinished {
                duration_ms: 0,
                thumbnail_png: None,
                error: Some("Native Windows capture is only supported on Windows".to_string()),
                finalize_error: Some("Native Windows capture is only supported on Windows".to_string()),
            }
        }
    }

    pub fn start_capture_pipeline(
        _app: AppHandle,
        _config: PipelineConfig,
    ) -> Result<CapturePipelineHandle, String> {
        Err("Native Windows capture is only supported on Windows".to_string())
    }
}

pub use platform::{start_capture_pipeline, CapturePipelineHandle};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_timestamps_are_exact_and_drift_free() {
        assert_eq!(frame_timestamp_hns(0, 30), 0);
        assert_eq!(frame_timestamp_hns(30, 30), 10_000_000);
        assert_eq!(frame_timestamp_hns(60, 60), 10_000_000);
        assert_eq!(frame_timestamp_hns(1800, 30), 600_000_000);
        assert_eq!(frame_duration_hns(30), 333_333);
        assert_eq!(frame_duration_hns(60), 166_666);
        assert_eq!(encoded_duration_ms(0, 30), 0);
        assert_eq!(encoded_duration_ms(30, 30), 1000);
        assert_eq!(encoded_duration_ms(90, 60), 1500);
        assert_eq!(pack_u32_pair(1920, 1080), (1920u64 << 32) | 1080u64);
    }
}
