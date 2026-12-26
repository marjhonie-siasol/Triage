/// Aspect-ratio-preserving destination rectangle inside the target video frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FitRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// Computes the centered letterbox/pillarbox destination rectangle that fits
/// `(src_w, src_h)` inside `(dst_w, dst_h)` without stretching or distortion.
pub fn compute_fit_rect(src_w: u32, src_h: u32, dst_w: u32, dst_h: u32) -> FitRect {
    if src_w == 0 || src_h == 0 || dst_w == 0 || dst_h == 0 {
        return FitRect {
            x: 0,
            y: 0,
            width: dst_w,
            height: dst_h,
        };
    }

    // Compare aspect ratios in u64 to avoid precision loss:
    // src_w / src_h vs dst_w / dst_h  <=>  src_w * dst_h vs dst_w * src_h
    let lhs = (src_w as u64).saturating_mul(dst_h as u64);
    let rhs = (dst_w as u64).saturating_mul(src_h as u64);

    let (fit_w, fit_h) = if lhs == rhs {
        (dst_w, dst_h)
    } else if lhs > rhs {
        // Source is wider than target -> fit width, letterbox top/bottom.
        let h = ((dst_w as f64) * (src_h as f64) / (src_w as f64))
            .round()
            .clamp(1.0, dst_h as f64) as u32;
        (dst_w, h)
    } else {
        // Source is taller than target -> fit height, pillarbox left/right.
        let w = ((dst_h as f64) * (src_w as f64) / (src_h as f64))
            .round()
            .clamp(1.0, dst_w as f64) as u32;
        (w, dst_h)
    };

    let x = (dst_w.saturating_sub(fit_w)) / 2;
    let y = (dst_h.saturating_sub(fit_h)) / 2;

    FitRect {
        x,
        y,
        width: fit_w,
        height: fit_h,
    }
}

/// Reusable, allocation-free-per-frame BGRA bilinear scaler with opaque black
/// (`#000000`) letterbox/pillarbox fill.
pub struct FrameScaler {
    dst_w: u32,
    dst_h: u32,
    last_src: (u32, u32),
    fit: FitRect,
    /// Precomputed horizontal sampling table: `(x0_byte_offset, x1_byte_offset, weight_0_to_256)`.
    x_lut: Vec<(usize, usize, u32)>,
    /// Precomputed vertical sampling table: `(y0, y1, weight_0_to_256)`.
    y_lut: Vec<(usize, usize, u32)>,
    output: Vec<u8>,
}

impl FrameScaler {
    pub fn new(dst_w: u32, dst_h: u32) -> Self {
        let mut output = vec![0u8; (dst_w as usize).saturating_mul(dst_h as usize).saturating_mul(4)];
        fill_opaque_black(&mut output);
        Self {
            dst_w,
            dst_h,
            last_src: (0, 0),
            fit: FitRect {
                x: 0,
                y: 0,
                width: dst_w,
                height: dst_h,
            },
            x_lut: Vec::with_capacity(dst_w as usize),
            y_lut: Vec::with_capacity(dst_h as usize),
            output,
        }
    }

    fn rebuild_luts(&mut self, src_w: u32, src_h: u32) {
        self.last_src = (src_w, src_h);
        self.fit = compute_fit_rect(src_w, src_h, self.dst_w, self.dst_h);
        fill_opaque_black(&mut self.output);

        self.x_lut.clear();
        let max_sx = src_w.saturating_sub(1) as f64;
        let fit_w = self.fit.width.max(1);
        for dx in 0..fit_w {
            let sx = if fit_w == 1 || src_w <= 1 {
                0.0
            } else {
                ((dx as f64 + 0.5) * (src_w as f64) / (fit_w as f64) - 0.5).clamp(0.0, max_sx)
            };
            let x0 = sx.floor() as usize;
            let x1 = (x0 + 1).min(src_w.saturating_sub(1) as usize);
            let wx = ((sx - x0 as f64) * 256.0).round().clamp(0.0, 256.0) as u32;
            self.x_lut.push((x0 * 4, x1 * 4, wx));
        }

        self.y_lut.clear();
        let max_sy = src_h.saturating_sub(1) as f64;
        let fit_h = self.fit.height.max(1);
        for dy in 0..fit_h {
            let sy = if fit_h == 1 || src_h <= 1 {
                0.0
            } else {
                ((dy as f64 + 0.5) * (src_h as f64) / (fit_h as f64) - 0.5).clamp(0.0, max_sy)
            };
            let y0 = sy.floor() as usize;
            let y1 = (y0 + 1).min(src_h.saturating_sub(1) as usize);
            let wy = ((sy - y0 as f64) * 256.0).round().clamp(0.0, 256.0) as u32;
            self.y_lut.push((y0, y1, wy));
        }
    }

    /// Scales a top-down BGRA source buffer (with row pitch `src_stride` bytes)
    /// into the pre-allocated output frame, preserving aspect ratio with opaque black bars.
    pub fn scale_bgra(&mut self, src: &[u8], src_w: u32, src_h: u32, src_stride: usize) -> &[u8] {
        if src_w == 0 || src_h == 0 || self.dst_w == 0 || self.dst_h == 0 {
            return &self.output;
        }
        let min_row_bytes = (src_w as usize).saturating_mul(4);
        if src_stride < min_row_bytes {
            return &self.output;
        }
        let required_src_bytes = (src_h.saturating_sub(1) as usize)
            .saturating_mul(src_stride)
            .saturating_add(min_row_bytes);
        if src.len() < required_src_bytes {
            return &self.output;
        }

        // Fast exact-size memcpy path (no scaling or letterboxing needed).
        let dst_stride = (self.dst_w as usize).saturating_mul(4);
        if src_w == self.dst_w && src_h == self.dst_h {
            self.last_src = (src_w, src_h);
            for y in 0..(self.dst_h as usize) {
                let src_off = y * src_stride;
                let dst_off = y * dst_stride;
                self.output[dst_off..dst_off + dst_stride]
                    .copy_from_slice(&src[src_off..src_off + dst_stride]);
            }
            return &self.output;
        }

        if self.last_src != (src_w, src_h) {
            self.rebuild_luts(src_w, src_h);
        }

        let fit_x_bytes = (self.fit.x as usize) * 4;
        let fit_y = self.fit.y as usize;

        for (dy, &(y0, y1, wy)) in self.y_lut.iter().enumerate() {
            let inv_wy = 256 - wy;
            let row0_base = y0 * src_stride;
            let row1_base = y1 * src_stride;
            let dst_row_base = (fit_y + dy) * dst_stride + fit_x_bytes;

            for (dx, &(x0_off, x1_off, wx)) in self.x_lut.iter().enumerate() {
                let inv_wx = 256 - wx;
                let w00 = inv_wx * inv_wy;
                let w10 = wx * inv_wy;
                let w01 = inv_wx * wy;
                let w11 = wx * wy;

                let p00 = row0_base + x0_off;
                let p10 = row0_base + x1_off;
                let p01 = row1_base + x0_off;
                let p11 = row1_base + x1_off;
                let out_off = dst_row_base + dx * 4;

                let b = (src[p00] as u32 * w00
                    + src[p10] as u32 * w10
                    + src[p01] as u32 * w01
                    + src[p11] as u32 * w11
                    + 32_768)
                    >> 16;
                let g = (src[p00 + 1] as u32 * w00
                    + src[p10 + 1] as u32 * w10
                    + src[p01 + 1] as u32 * w01
                    + src[p11 + 1] as u32 * w11
                    + 32_768)
                    >> 16;
                let r = (src[p00 + 2] as u32 * w00
                    + src[p10 + 2] as u32 * w10
                    + src[p01 + 2] as u32 * w01
                    + src[p11 + 2] as u32 * w11
                    + 32_768)
                    >> 16;

                self.output[out_off] = b as u8;
                self.output[out_off + 1] = g as u8;
                self.output[out_off + 2] = r as u8;
                self.output[out_off + 3] = 255;
            }
        }

        &self.output
    }
}

/// Fills a BGRA buffer with opaque black (`#000000`, `B=0, G=0, R=0, A=255`).
pub fn fill_opaque_black(bgra: &mut [u8]) {
    for px in bgra.chunks_exact_mut(4) {
        px[0] = 0;
        px[1] = 0;
        px[2] = 0;
        px[3] = 255;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_16_by_9_fills_full_frame_for_upscale_and_downscale() {
        assert_eq!(
            compute_fit_rect(1920, 1080, 1920, 1080),
            FitRect { x: 0, y: 0, width: 1920, height: 1080 }
        );
        // Downscale 4K -> 1080p
        assert_eq!(
            compute_fit_rect(3840, 2160, 1920, 1080),
            FitRect { x: 0, y: 0, width: 1920, height: 1080 }
        );
        // Upscale 1080p -> 1440p & 2160p
        assert_eq!(
            compute_fit_rect(1920, 1080, 2560, 1440),
            FitRect { x: 0, y: 0, width: 2560, height: 1440 }
        );
        assert_eq!(
            compute_fit_rect(1920, 1080, 3840, 2160),
            FitRect { x: 0, y: 0, width: 3840, height: 2160 }
        );
    }

    #[test]
    fn preserves_aspect_ratio_for_16_10_ultrawide_4_3_and_portrait() {
        // 16:10 laptop (1920x1200) into 1920x1080 -> pillarbox left/right
        let r_16_10 = compute_fit_rect(1920, 1200, 1920, 1080);
        assert_eq!(r_16_10, FitRect { x: 96, y: 0, width: 1728, height: 1080 });

        // 21:9 ultrawide (3440x1440) into 1920x1080 -> letterbox top/bottom
        let r_21_9 = compute_fit_rect(3440, 1440, 1920, 1080);
        assert_eq!(r_21_9.x, 0);
        assert_eq!(r_21_9.width, 1920);
        assert_eq!(r_21_9.height, 804);
        assert_eq!(r_21_9.y, (1080 - 804) / 2);

        // 4:3 window (1024x768) into 1920x1080 -> pillarbox left/right (1440x1080)
        let r_4_3 = compute_fit_rect(1024, 768, 1920, 1080);
        assert_eq!(r_4_3, FitRect { x: 240, y: 0, width: 1440, height: 1080 });

        // Portrait monitor/window (1080x1920) into 1920x1080 -> pillarbox (608x1080)
        let r_portrait = compute_fit_rect(1080, 1920, 1920, 1080);
        assert_eq!(r_portrait.y, 0);
        assert_eq!(r_portrait.height, 1080);
        assert_eq!(r_portrait.width, 608);
        assert_eq!(r_portrait.x, (1920 - 608) / 2);
    }

    #[test]
    fn frame_scaler_fills_pillarbox_with_opaque_black_and_preserves_color() {
        // 4x4 solid coral-red BGRA source (R=0xFF, G=0x65, B=0x68, A=0xFF)
        let mut src = Vec::with_capacity(4 * 4 * 4);
        for _ in 0..16 {
            src.extend_from_slice(&[0x68, 0x65, 0xFF, 0xFF]);
        }

        // Fit 1:1 source into 8x4 target -> centered 4x4 box at x=2..6, bars at x=0..2 and x=6..8
        let mut scaler = FrameScaler::new(8, 4);
        let out = scaler.scale_bgra(&src, 4, 4, 16);
        assert_eq!(out.len(), 8 * 4 * 4);

        // Left pillarbox pixel (x=0, y=0) is opaque black
        assert_eq!(&out[0..4], &[0, 0, 0, 255]);
        // Right pillarbox pixel (x=7, y=0) is opaque black
        assert_eq!(&out[7 * 4..8 * 4], &[0, 0, 0, 255]);
        // Inside scaled image (x=3, y=2) is exact coral-red BGRA
        let inner = (2 * 8 + 3) * 4;
        assert_eq!(&out[inner..inner + 4], &[0x68, 0x65, 0xFF, 255]);
    }

    #[test]
    fn frame_scaler_handles_padded_source_stride() {
        // 2x2 solid green with 16-byte row pitch (8 bytes data + 8 bytes padding)
        let mut src = vec![0u8; 32];
        for row in 0..2 {
            for col in 0..2 {
                let off = row * 16 + col * 4;
                src[off..off + 4].copy_from_slice(&[0x10, 0xE0, 0x20, 0xFF]);
            }
        }

        let mut scaler = FrameScaler::new(2, 2);
        let out = scaler.scale_bgra(&src, 2, 2, 16);
        assert_eq!(out.len(), 16);
        for px in out.chunks_exact(4) {
            assert_eq!(px, &[0x10, 0xE0, 0x20, 255]);
        }
    }
}
