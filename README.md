<div align="center">

# 🎹 Strudel Block Studio

**Susun bloknya. Tekan Play. Dengarkan apa yang berubah.**

Studio musik visual untuk anak usia 6–11 tahun, orang tua, dan guru.
Buat lagu tanpa mengetik kode, lalu intip pola Strudel di balik bunyinya.

[Mulai di komputer](#jalankan-di-komputer) · [Coba remix](#tantangan-remix) · [Panduan suara](docs/sound-packs.md) · [Dokumentasi](docs/index.md)

![Preset 8-Bit Adventure sedang diputar pada 136 BPM. Blok drum dan melodi di kiri, kode Strudel di kanan.](docs/images/studio.png)

*8-Bit Adventure · 136 BPM · Dua melodi chiptune, satu pola drum, dan sedikit suara laser.*

</div>

## Tantangan remix

**Bisakah kamu mengubah suara drum setiap empat putaran tanpa mengubah melodinya?**

1. Pilih **8-Bit Adventure** dari daftar lagu, lalu tekan **Play**.
2. Temukan blok ungu **Every 4 Loops do 2x Faster**. Dengarkan kapan drum mulai bermain dua kali lebih cepat.
3. Ganti **2x Faster** dengan **Underwater**. Biarkan kedua blok **Melody** tetap di tempatnya.
4. Buka **Peek at Code** dan cari `.every(4`. Coba tebak apa yang akan terdengar jika angka 4 diganti menjadi 2.

Drum berubah sendiri karena hanya **Drum Beat** yang berada di dalam blok ungu. Untuk percobaan berikutnya, pindahkan satu melodi ke dalam blok itu dan dengarkan bedanya.

## Dari ketukan ke lagu

| Kalau ingin… | Coba ini |
| --- | --- |
| Membuat irama | Nyalakan titik di **Drum Beat**. Untuk pola yang lebih panjang, gunakan drum machine hingga 16 baris dan 32 langkah. |
| Memainkan akor | Buka **Piano roll** dan aktifkan C4, E4, dan G4 di kolom yang sama. Ketiganya membentuk akor C mayor. |
| Membuat suara sendiri | Pilih bentuk gelombang di **Synth**, lalu ubah *attack* dan *release* untuk mendengar bagaimana nada muncul dan menghilang. |
| Menyusun bagian lagu | Gunakan **Play Together** untuk menumpuk suara dan **Play One After Another** untuk memainkannya bergiliran. |
| Belajar sambil bermain | Buka **Missions** untuk mencoba enam tantangan terpandu. |

## Jalankan di komputer

Siapkan **Git** dan **Node.js 24** beserta npm. Jalankan perintah berikut di terminal.

```sh
git clone https://github.com/chndranndr/strudel-block.git
cd strudel-block
npm ci
npm run dev
```

Buka alamat lokal yang ditampilkan Vite, lalu tekan **Play** untuk mengaktifkan audio.

### Pakai di kelas tanpa internet

Buat versi produksi dengan `npm run build`, lalu jalankan `npm run preview`. Buka alamat yang ditampilkan di browser dan tunggu **Ready to play offline!**. Sebelum kelas dimulai, putuskan koneksi internet dan muat ulang halaman pada browser yang sama.

Studio membawa **15 sampel bawaan** dan bisa dipakai tanpa akun. Untuk menambah suara, buka **Library**. [Panduan sound pack](docs/sound-packs.md) menjelaskan cara memasang WAV lokal atau membuka koleksi opsional berisi 848 suara. Unduhan koleksi lengkap sekitar 2,82 GB.

## Simpan dan bagikan

- **Share** membuat tautan berisi susunan blok. Penerima perlu memiliki sampel tambahan yang sama agar bunyinya cocok.
- **Library → Save project** menyimpan berkas `.studio` yang bisa diedit lagi. Sampel dari paket berlabel CC0 yang dipakai lagu ikut disertakan. Sampel pribadi dan bank dari folder lokal tetap berupa referensi.
- **Save WAV** menyimpan rekaman audio untuk didengarkan di luar studio.

## Untuk pengembang

[Blockly](https://github.com/google/blockly) menangani editor visual. Kompiler TypeScript menerjemahkan susunan blok menjadi pola [Strudel](https://strudel.cc/) untuk pemutaran dan tampilan kode. Audio melewati limiter sebelum keluar ke speaker atau direkam ke WAV.

| Perintah | Kegunaan |
| --- | --- |
| `npm run check` | Periksa tipe, format, dokumentasi, dan batas arsitektur. |
| `npm test` | Jalankan tes unit dengan Vitest. |
| `npm run build` | Bangun PWA statis ke folder `dist/`. |
| `npm run legibility` | Periksa tampilan, aksesibilitas, dan galat browser setelah build. |
| `npm run eval` | Uji alur pengguna, operasi offline, dan ukuran bundle. |
| `npm run parity:inventory` | Petakan operasi Strudel ke blok visual. |
| `npm run parity:audio` | Bandingkan render audio blok dengan pola Strudel acuan. |

**Status proyek** — Kesetaraan musikal dengan Strudel masih dalam pengujian. [Catatan implementasi](docs/plans/strudel-parity.md) merinci cakupan, toleransi audio, dan fitur yang masih terbuka.

[Arsitektur](docs/architecture.md) · [Kualitas dan pengujian](docs/quality.md) · [Keamanan audio dan privasi](docs/reliability-security.md) · [Panduan kontribusi](AGENTS.md)
