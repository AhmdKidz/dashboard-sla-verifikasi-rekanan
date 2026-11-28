import * as XLSX from 'xlsx';

const DEMO_COMPANIES = [
  'PT Nusantara Konstruksi Demo',
  'PT Karya Mandiri Simulasi',
  'CV Bangun Sejahtera Demo',
  'PT Prima Baja Nusantara',
  'PT Citra Rekayasa Teknik',
  'CV Maju Bersama Logistik',
  'PT Sinar Material Utama',
  'PT Pilar Infrastruktur Demo',
  'CV Tunas Karya Teknik',
  'PT Graha Engineering Demo',
  'PT Cipta Solusi Pengadaan',
  'CV Bintang Konstruksi',
  'PT Dharma Beton Simulasi',
  'PT Surya Energi Pratama',
  'CV Mitra Utama Supply',
  'PT Jaya Abadi Kontraktor',
  'PT Mega Arsitektur Demo',
  'CV Sentosa Alat Berat',
  'PT Anugerah Konsultan RI',
  'PT Delta Mekanikal Demo',
  'CV Harmoni Elektrikal',
  'PT Lestari Pondasi Demo',
  'PT Global Survey Teknik',
  'CV Agung Jaya Material',
];

const DEMO_MANDORS = [
  'Mandor Budi Simulasi',
  'Mandor Slamet Contoh',
  'Mandor Agus Demo',
  'Mandor Bagus Simulasi',
  'Mandor Rahmat Contoh',
  'Mandor Yanto Demo',
  'Mandor Dedi Simulasi',
  'Mandor Eko Contoh',
  'Mandor Wahyu Demo',
  'Mandor Arif Simulasi',
  'Mandor Joko Contoh',
  'Mandor Rudi Demo',
];

const DEMO_DIVISIONS = [
  'Divisi Operasional A',
  'Divisi Operasional B',
  'Divisi Gedung Demo',
  'Divisi Sipil Simulasi',
  'Divisi Energi & Pabrik',
];

const VERIFIERS: Record<string, string> = {
  Teknik: 'Verifikator_Teknik_01',
  Keuangan: 'Verifikator_Keuangan_01',
  Legal: 'Verifikator_Legal_01',
  BIM: 'Verifikator_BIM_01',
  'CQSMS/QHSSE': 'Verifikator_QHSSE_01',
};

function dateToExcelSerial(d: Date): number {
  return d.getTime() / 86400000 + 25569;
}

/** Generate a 100% synthetic Excel File object for live portfolio demo mode. */
export function buildSyntheticDemoExcelFile(): File {
  const rows: Record<string, string | number>[] = [];
  let rowNo = 1;
  let rowId = 10001;

  const baseStartMs = Date.UTC(2025, 1, 10, 8, 30); // Feb 2025
  const maxEndMs = Date.UTC(2026, 10, 8, 16, 0); // Nov 2026

  const addDays = (ms: number, days: number, jitterHours = 0) =>
    Math.min(maxEndMs, ms + days * 86400000 + jitterHours * 3600000);

  // 1. Generate 24 Badan Usaha vendors with varied cycles (fast, rejected/revised, queued, stagnant)
  DEMO_COMPANIES.forEach((name, idx) => {
    const idVendor = 110001 + idx * 17;
    const divisi = DEMO_DIVISIONS[idx % DEMO_DIVISIONS.length];
    const startOffsetDays = Math.floor((idx / DEMO_COMPANIES.length) * 560);
    let curMs = addDays(baseStartMs, startOffsetDays, (idx % 5) + 1);

    const pushRow = (
      act: string,
      st: number,
      byLogin: number,
      msgBy: string,
      message: string,
      tsMs: number
    ) => {
      rows.push({
        No: rowNo++,
        ID: rowId++,
        'ID Vendor': idVendor,
        'Nama Perusahaan': name,
        Message: message,
        Message_Tanggal: dateToExcelSerial(new Date(tsMs)),
        Message_by: msgBy,
        'Tipe Acitivity': act,
        Status: st,
        'By Login': byLogin,
        'Dari Modul': byLogin === 1 ? 'Vendor Portal' : 'Admin Verifikasi',
      });
    };

    pushRow(
      'Konfirmasi Selesai',
      1,
      1,
      name,
      `Rekanan (${name}) telah melakukan konfirmasi selesai registrasi untuk bekerja pada ${divisi}`,
      curMs
    );

    const outcome = idx % 6; // 0,1,2: Approved; 3: Pending Verifier; 4: Pending Vendor Revision; 5: Long Stagnant
    const bidangs = ['Teknik', 'Keuangan', 'Legal', 'BIM', 'CQSMS/QHSSE'];

    for (let bIdx = 0; bIdx < bidangs.length; bIdx++) {
      const b = bidangs[bIdx];
      const verifBy = VERIFIERS[b];
      const fastMode = curMs >= Date.UTC(2026, 9, 1); // Post-Oct 2026 faster SLA

      if (outcome === 3 && bIdx >= 3) {
        // Leaves remaining steps in verifier queue
        break;
      }

      const verifWait = fastMode ? 0.8 + (idx % 3) * 0.6 : 1.5 + ((idx + bIdx) % 4) * 1.1;
      curMs = addDays(curMs, verifWait, 2);

      // Some vendors get rejected once or twice in Keuangan/Legal/Teknik
      const needsRevision = (outcome === 1 && (b === 'Keuangan' || b === 'Legal')) ||
        (outcome === 4 && b === 'Legal') ||
        (outcome === 5 && b === 'Keuangan');

      if (needsRevision) {
        pushRow(
          `Verifikasi ${b}`,
          2,
          0,
          verifBy,
          `Verifikasi ${b} ditolak (revisi dokumen diperlukan)`,
          curMs
        );

        if (outcome === 4 || outcome === 5) {
          // Stays waiting on vendor revision
          break;
        }

        const revDelay = b === 'Legal' ? 9 + (idx % 7) : 6 + (idx % 5);
        curMs = addDays(curMs, revDelay, 3);
        pushRow(
          `Konfirmasi Revisi Selesai ${b}`,
          1,
          1,
          name,
          `Rekanan (${name}) mengunggah perbaikan dokumen ${b}`,
          curMs
        );
        curMs = addDays(curMs, fastMode ? 1.1 : 2.2, 1);
      }

      pushRow(
        `Verifikasi ${b}`,
        1,
        0,
        verifBy,
        `Verifikasi ${b} disetujui`,
        curMs
      );
      curMs = addDays(curMs, 0.3, 1);
      pushRow(
        `Approve ${b}`,
        1,
        0,
        verifBy,
        `Approve ${b} selesai`,
        curMs
      );
    }

    if (outcome <= 2) {
      curMs = addDays(curMs, curMs >= Date.UTC(2026, 9, 1) ? 1.2 : 3.4, 2);
      pushRow(
        'Approve Rekanan Terseleksi',
        1,
        0,
        'Approver_Final_01',
        `Rekanan (${name}) disetujui sebagai Rekanan Terseleksi`,
        curMs
      );
    }
  });

  // 2. Generate 12 Mandor records
  DEMO_MANDORS.forEach((name, idx) => {
    const idVendor = 805001 + idx * 13;
    const divisi = DEMO_DIVISIONS[idx % DEMO_DIVISIONS.length];
    let curMs = addDays(baseStartMs, 120 + idx * 32, 3);

    const pushMandor = (
      act: string,
      st: number,
      byLogin: number,
      msgBy: string,
      message: string,
      tsMs: number
    ) => {
      rows.push({
        No: rowNo++,
        ID: rowId++,
        'ID Vendor': idVendor,
        'Nama Perusahaan': name,
        Message: message,
        Message_Tanggal: dateToExcelSerial(new Date(tsMs)),
        Message_by: msgBy,
        'Tipe Acitivity': act,
        Status: st,
        'By Login': byLogin,
        'Dari Modul': byLogin === 1 ? 'Vendor Portal' : 'Admin Verifikasi',
      });
    };

    pushMandor(
      'Konfirmasi Selesai Mandor',
      1,
      1,
      name,
      `Rekanan Mandor (${name}) konfirmasi selesai registrasi untuk bekerja pada ${divisi}`,
      curMs
    );

    curMs = addDays(curMs, 1.4, 2);
    if (idx % 4 === 2) {
      pushMandor('Verifikasi Teknik', 2, 0, VERIFIERS.Teknik, 'Revisi lampiran pengalaman kerja Mandor', curMs);
      curMs = addDays(curMs, 11 + idx, 1);
      pushMandor('Konfirmasi Revisi Selesai Teknik', 1, 1, name, 'Perbaikan berkas Mandor diunggah', curMs);
      curMs = addDays(curMs, 1.8, 2);
    }

    if (idx % 4 !== 3) {
      pushMandor('Verifikasi Teknik', 1, 0, VERIFIERS.Teknik, 'Verifikasi Teknik Mandor disetujui', curMs);
      curMs = addDays(curMs, 0.8, 1);
      pushMandor('Approve Teknik', 1, 0, 'Approver_Final_01', `Approve Teknik Mandor (${name}) selesai`, curMs);
    }
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Log Registrasi');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new File([out], 'demo_vendor_log_simulasi.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
