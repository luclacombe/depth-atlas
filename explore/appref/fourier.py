"""Field groups `relief`, `tone` and `fourier` (engine.md 4.2): the reference for render/fields/{relief,fourier}.ts.

Inputs are the float32 fields the browser keeps (`Fields.as_float32()`: lum, eq, mask, nx, ds); outputs are the
float32 textures. Spectra are float64 (numpy.fft); CLAHE is cv2's 16-bit path, which clahe.ts ports exactly.

Two exactness rules, shared with the TypeScript port:
- The spectrum of a channel is fft2(channel) with the DC bin set to exactly 0. That is the lab's
  fft2(channel - mean) in exact arithmetic; in floating point the lab's DC is a rounding residue whose sign flips
  the DC phasor (+-1 / N^2 on every pixel of a phase-only image, about 0.2% of its scale).
- A constant channel has no spectrum (all zeros), so its phase-only image is 0, and divisors below TINY give 0.
"""
from __future__ import annotations

import cv2
import numpy as np
from scipy.ndimage import gaussian_filter

from .derive import normals_from_ds, safe_div

# (f0, f1) cycles per pixel: one octave below the lab's band, the lab's (round2.fourier_bandpass), one above
BANDS = ((0.0175, 0.035), (0.035, 0.07), (0.07, 0.14))
RELIEF_K = 0.08


def clahe16(u16, clip, tiles=8):
    """OpenCV CLAHE on uint16 (65536 bins), tiles x tiles grid."""
    return cv2.createCLAHE(clipLimit=clip, tileGridSize=(tiles, tiles)).apply(u16)


def integrate_normals(n):
    """lab integrate_normals (round2.py): Frankot-Chellappa, the least-squares height whose gradients match the
    normals, solved in Fourier space (periodic). nz is clipped at 0.25 so a near-vertical normal (a steep silhouette)
    cannot send the slope -nx / nz to infinity."""
    N = n.shape[0]
    nz = np.clip(n[..., 2], 0.25, 1)
    P, Q = np.fft.fft2(-n[..., 0] / nz), np.fft.fft2(-n[..., 1] / nz)
    wy, wx = np.meshgrid(np.fft.fftfreq(N) * 2 * np.pi, np.fft.fftfreq(N) * 2 * np.pi, indexing="ij")
    Z = (-1j * wx * P - 1j * wy * Q) / (wx**2 + wy**2 + 1e-9)
    Z[0, 0] = 0
    return np.real(np.fft.ifft2(Z))


def relief(ds, eq, mask):
    """lab relief_depth (engine.md 4.2): the high-pass of the integrated normals, over the subject std, added to eq,
    then CLAHE. The browser keeps ds, not the full normal map, so the normals are derived from it again, as
    float32 like the base fields."""
    n = normals_from_ds(ds.astype(np.float64)).astype(np.float32)
    Z = integrate_normals(n.astype(np.float64))
    det = Z - gaussian_filter(Z, 10)
    sub = det[mask > 0.5]
    det = safe_div(det, sub.std() if sub.size else 0.0)
    d = np.clip(eq + RELIEF_K * det, 0, 1)
    c = clahe16((d * 65535).astype(np.uint16), 2.5)  # astype truncates, as the lab
    return c.astype(np.float32) / 65535


def tone(lum):
    """lab _clahe01(gaussian_filter(lum, 1.0)) (round3.py): float32 throughout, as the lab; + blur(tone, 1)."""
    lb = np.clip(gaussian_filter(lum.astype(np.float32), 1.0), 0, 1)
    t = (clahe16((lb * 65535).astype(np.uint16), 2.0) / 65535).astype(np.float32)
    return t, gaussian_filter(t, 1.0)


def spectrum(ch):
    if ch.min() == ch.max():
        return np.zeros(ch.shape, np.complex128)
    F = np.fft.fft2(ch.astype(np.float64))
    F[0, 0] = 0
    return F


def phasor(F):
    """exp(i angle(F)) = F / |F|, and 1 where F is exactly 0 (numpy's angle(0) = 0)."""
    a = np.abs(F)
    return np.where(a > 0, F / np.where(a > 0, a, 1), 1)


def phase_only(F):
    """lab _phase_only without its 0.55 gamma (moved to the shader). A constant channel gives 0."""
    if not F.any():
        return np.zeros(F.shape)
    r = gaussian_filter(np.abs(np.real(np.fft.ifft2(phasor(F)))), 1.3)
    return np.clip(safe_div(r, np.percentile(r, 99.5)), 0, 1)


def swap(F_amp, F_phase):
    """lab fourier_swap before its ramp: amplitude of one spectrum, phase of the other, scaled p1..p99.5."""
    r = np.real(np.fft.ifft2(np.abs(F_amp) * phasor(F_phase)))
    lo, hi = np.percentile(r, [1, 99.5])
    return np.clip(safe_div(r - lo, hi - lo), 0, 1)


def band_filter(n, f0, f1):
    fy, fx = np.meshgrid(np.fft.fftfreq(n), np.fft.fftfreq(n), indexing="ij")
    f = np.hypot(fx, fy)
    return np.exp(-(((f - (f0 + f1) / 2) / ((f1 - f0) / 2)) ** 2))


def bandpass(F, f0, f1):
    """lab fourier_bandpass before its colouring: one Gaussian ring of frequencies, 0.5 + r / (2 p99.5(|r|))."""
    r = np.real(np.fft.ifft2(F * band_filter(F.shape[0], f0, f1)))
    return np.clip(0.5 + safe_div(r, 2 * np.percentile(np.abs(r), 99.5)), 0, 1)


def spectrum_view(F):
    """The field view of the spectrum (engine.md 4.2, 4.4): log1p |F|, zero frequency at the centre, over its max.
    F is spectrum()'s, DC already 0, so the centre pixel is 0 and the max is the strongest real frequency."""
    s = np.fft.fftshift(np.log1p(np.abs(F)))
    return safe_div(s, s.max())


def fourier(lum, eq, nx):
    """uF0 = (phase lum, phase eq, phase nx, swap), uF1 = (band low, mid, high, spectrum); each N x N x 4 float32."""
    Fl, Fe, Fn = spectrum(lum), spectrum(eq), spectrum(nx)
    f0 = np.dstack([phase_only(Fl), phase_only(Fe), phase_only(Fn), swap(Fl, Fe)])
    f1 = np.dstack([*(bandpass(Fl, a, b) for a, b in BANDS), spectrum_view(Fl)])
    return f0.astype(np.float32), f1.astype(np.float32)
