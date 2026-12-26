/// Maximum width in pixels for generated session thumbnails.
pub const THUMBNAIL_MAX_WIDTH: u32 = 480;

/// Computes aspect-ratio-preserving thumbnail dimensions capped at `max_width`.
/// Never upscales frames already narrower than `max_width`.
pub fn compute_thumbnail_dimensions(src_w: u32, src_h: u32, max_width: u32) -> (u32, u32) {
    if src_w == 0 || src_h == 0 || max_width == 0 {
        return (1, 1);
    }
    if src_w <= max_width {
        return (src_w, src_h);
    }
    let out_w = max_width;
    let out_h = ((out_w as f64) * (src_h as f64) / (src_w as f64))
        .round()
        .max(1.0) as u32;
    (out_w, out_h)
}

/// Downscales a top-down BGRA frame to at most `max_width` pixels wide (preserving
/// aspect ratio) and encodes it as a standard 8-bit RGB PNG byte buffer.
pub fn encode_bgra_thumbnail_png(
    bgra: &[u8],
    src_w: u32,
    src_h: u32,
    max_width: u32,
) -> Result<Vec<u8>, String> {
    let expected = (src_w as usize)
        .checked_mul(src_h as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| "Thumbnail source dimensions overflowed".to_string())?;
    if src_w == 0 || src_h == 0 || bgra.len() < expected {
        return Err("Invalid BGRA buffer for thumbnail encoding".to_string());
    }

    let (dst_w, dst_h) = compute_thumbnail_dimensions(src_w, src_h, max_width);
    let mut rgb = vec![0u8; (dst_w as usize) * (dst_h as usize) * 3];

    let max_sx = src_w.saturating_sub(1) as f64;
    let max_sy = src_h.saturating_sub(1) as f64;
    let src_stride = (src_w as usize) * 4;

    for dy in 0..(dst_h as usize) {
        let sy = if dst_h == 1 || src_h == 1 {
            0.0
        } else {
            ((dy as f64 + 0.5) * (src_h as f64) / (dst_h as f64) - 0.5).clamp(0.0, max_sy)
        };
        let y0 = sy.floor() as usize;
        let y1 = (y0 + 1).min(src_h.saturating_sub(1) as usize);
        let wy = ((sy - y0 as f64) * 256.0).round().clamp(0.0, 256.0) as u32;
        let inv_wy = 256 - wy;

        let row0 = y0 * src_stride;
        let row1 = y1 * src_stride;

        for dx in 0..(dst_w as usize) {
            let sx = if dst_w == 1 || src_w == 1 {
                0.0
            } else {
                ((dx as f64 + 0.5) * (src_w as f64) / (dst_w as f64) - 0.5).clamp(0.0, max_sx)
            };
            let x0 = sx.floor() as usize;
            let x1 = (x0 + 1).min(src_w.saturating_sub(1) as usize);
            let wx = ((sx - x0 as f64) * 256.0).round().clamp(0.0, 256.0) as u32;
            let inv_wx = 256 - wx;

            let w00 = inv_wx * inv_wy;
            let w10 = wx * inv_wy;
            let w01 = inv_wx * wy;
            let w11 = wx * wy;

            let p00 = row0 + x0 * 4;
            let p10 = row0 + x1 * 4;
            let p01 = row1 + x0 * 4;
            let p11 = row1 + x1 * 4;

            let b = (bgra[p00] as u32 * w00
                + bgra[p10] as u32 * w10
                + bgra[p01] as u32 * w01
                + bgra[p11] as u32 * w11
                + 32_768)
                >> 16;
            let g = (bgra[p00 + 1] as u32 * w00
                + bgra[p10 + 1] as u32 * w10
                + bgra[p01 + 1] as u32 * w01
                + bgra[p11 + 1] as u32 * w11
                + 32_768)
                >> 16;
            let r = (bgra[p00 + 2] as u32 * w00
                + bgra[p10 + 2] as u32 * w10
                + bgra[p01 + 2] as u32 * w01
                + bgra[p11 + 2] as u32 * w11
                + 32_768)
                >> 16;

            let out_off = (dy * (dst_w as usize) + dx) * 3;
            rgb[out_off] = r as u8;
            rgb[out_off + 1] = g as u8;
            rgb[out_off + 2] = b as u8;
        }
    }

    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, dst_w, dst_h);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("Failed writing PNG header: {e}"))?;
        writer
            .write_image_data(&rgb)
            .map_err(|e| format!("Failed writing PNG data: {e}"))?;
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thumbnail_dimensions_downscale_preserving_aspect_ratio() {
        assert_eq!(compute_thumbnail_dimensions(1920, 1080, 480), (480, 270));
        assert_eq!(compute_thumbnail_dimensions(2560, 1440, 480), (480, 270));
        assert_eq!(compute_thumbnail_dimensions(3840, 2160, 480), (480, 270));
        assert_eq!(compute_thumbnail_dimensions(1920, 1200, 480), (480, 300));
        // Smaller than max_width is preserved without upscaling
        assert_eq!(compute_thumbnail_dimensions(320, 240, 480), (320, 240));
        // Degenerate zero inputs clamp safely
        assert_eq!(compute_thumbnail_dimensions(0, 1080, 480), (1, 1));
    }

    #[test]
    fn encodes_valid_png_with_expected_dimensions() {
        // 16x9 synthetic frame
        let mut bgra = Vec::with_capacity(16 * 9 * 4);
        for _ in 0..(16 * 9) {
            bgra.extend_from_slice(&[0x40, 0x80, 0xF0, 0xFF]);
        }
        let png_bytes = encode_bgra_thumbnail_png(&bgra, 16, 9, 8).expect("valid png");
        // PNG magic signature
        assert_eq!(&png_bytes[..8], b"\x89PNG\r\n\x1a\n");

        let decoder = png::Decoder::new(std::io::Cursor::new(&png_bytes));
        let reader = decoder.read_info().expect("decode png header");
        assert_eq!(reader.info().width, 8);
        assert_eq!(reader.info().height, 5); // round(8 * 9 / 16) = 5
    }
}
