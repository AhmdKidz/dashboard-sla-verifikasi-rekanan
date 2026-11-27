import * as XLSX from 'xlsx';

// Excluded internal test / dummy vendor IDs
export const DUMMY_IDS = new Set([
  0,
  1041016,
  8012565,
  1080529,
  1080822,
  1080662,
  1080833,
  8004443,
  8014071,
  1163922,
  1164247,
  1192578,
  1201454,
  8014148,
  1220175,
  1220181,
  1220183,
  1220146,
]);

export const SERIAL_2025_START = 45658; // 2025-01-01
export const SERIAL_2026_APR = 46113;   // 2026-04-01
export const SERIAL_2026_OCT = 46296;   // 2026-10-01

export function serialToDateParts(serial) {
  if (!serial || Number.isNaN(serial)) return null;
  const utcDays = Math.floor(serial - 25569);
  const utcValue = utcDays * 86400;
  const totalSeconds = Math.round((serial - Math.floor(serial)) * 86400);
  const d = new Date((utcValue + totalSeconds) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const quarter = Math.ceil(month / 3);
  return {
    year,
    month,
    day,
    hour,
    minute,
    iso: `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}`,
    display: `${pad(day)}/${pad(month)}/${year} ${pad(hour)}:${pad(minute)}`,
    yearMonth: `${year}-${pad(month)}`,
    triwulan: `Q${quarter} ${year}`,
  };
}

export function getBidang(act) {
  if (!act) return 'Umum';
  if (act.includes('Teknik') || act.includes('Teknis')) return 'Teknik';
  if (act.includes('Keuangan')) return 'Keuangan';
  if (act.includes('Legal')) return 'Legal';
  if (act.includes('BIM')) return 'BIM';
  if (act.includes('CQSMS') || act.includes('QHSSE')) return 'CQSMS/QHSSE';
  if (act.includes('Terseleksi')) return 'Final Approval';
  if (act.includes('Mandor')) return 'Mandor';
  return 'Umum';
}

export function getStatusLabel(st) {
  if (st === 1) return 'Approve';
  if (st === 2) return 'Reject';
  if (st === 0) return 'Reset';
  return String(st);
}

export function extractDivisi(msg) {
  if (!msg) return '';
  const m = String(msg).match(/bekerja pada\s+([^\r\n]+)/i);
  if (m) {
    return m[1].trim().replace(/[.,;]+$/, '');
  }
  const m2 = String(msg).match(/Divisi\s+([A-Za-z0-9 &/\-]+)/i);
  if (m2) {
    return `Divisi ${m2[1].trim()}`.replace(/[.,;]+$/, '');
  }
  return '';
}

export function getPeriode3(serial) {
  if (serial < SERIAL_2026_APR) return 'Periode 1';
  if (serial < SERIAL_2026_OCT) return 'Periode 2';
  return 'Periode 3';
}

export function parseRegistrationWorkbookObject(wb, options = {}) {
  const { exclude2024 = true, excludeDummies = true } = options;

  const sheetName = wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];

  let exportTimestamp = '';
  const cellA3 = ws['A3']?.v ? String(ws['A3'].v) : '';
  const tsMatch = cellA3.match(/Tanggal Export\s*:\s*(.+)/i);
  if (tsMatch) exportTimestamp = tsMatch[1].trim();

  const cellA1 = ws['A1']?.v ? String(ws['A1'].v).trim() : '';
  const range = cellA1 === 'No' ? 0 : 4;
  const rawRows = XLSX.utils.sheet_to_json(ws, { range, defval: '' });

  const byId = new Map();
  let dummyRowsRemoved = 0;
  const dummyIdsSeen = new Set();

  for (const r of rawRows) {
    const idV = Number(r['ID Vendor']) || 0;
    let comp = String(r['Nama Perusahaan'] || '').trim().replace(/\u00A0/g, ' ');
    if (!comp) {
      const m = String(r['Message'] || '').match(/Rekanan\s+(?:Mandor\s+)?\((.*?)\)/i);
      if (m) comp = m[1].trim();
    }
    if (excludeDummies && DUMMY_IDS.has(idV)) {
      dummyRowsRemoved++;
      dummyIdsSeen.add(idV);
      continue;
    }
    const ser = Number(r['Message_Tanggal']) || 0;
    if (!ser) continue;

    if (!byId.has(idV)) {
      byId.set(idV, { idV, comp, minSer: ser, maxSer: ser, rows: [] });
    }
    const g = byId.get(idV);
    if (!g.comp && comp) g.comp = comp;
    if (ser < g.minSer) g.minSer = ser;
    if (ser > g.maxSer) g.maxSer = ser;
    g.rows.push({ ...r, _comp: comp, _ser: ser });
  }

  let vendors2024Excluded = 0;
  let rows2024Excluded = 0;
  let dupRemoved = 0;

  const cleanLogs = [];
  const cleanVendors = [];
  const sortedIds = [...byId.keys()].sort((a, b) => a - b);

  let maxDatasetSerial = 0;

  for (const idV of sortedIds) {
    const g = byId.get(idV);
    if (exclude2024 && g.minSer < SERIAL_2025_START) {
      vendors2024Excluded++;
      rows2024Excluded += g.rows.length;
      continue;
    }

    g.rows.sort((a, b) => (a._ser - b._ser) || (Number(a['ID']) - Number(b['ID'])));
    const seen = new Set();
    const ds = [];
    for (const r of g.rows) {
      const minKey = Math.round(r._ser * 1440);
      const act = String(r['Tipe Acitivity'] || r['Tipe Activity'] || '').trim();
      const st = Number(r['Status']);
      const key = `${minKey}|${act}|${st}`;
      if (seen.has(key)) {
        dupRemoved++;
        continue;
      }
      seen.add(key);
      ds.push(r);
    }

    if (ds.length === 0) continue;

    const isMandor = String(idV).startsWith('8');
    const tipeRekanan = isMandor ? 'Mandor' : 'Badan Usaha';

    let divisi = 'Tidak Tercantum';
    for (const r of ds) {
      const found = extractDivisi(r['Message']);
      if (found) {
        divisi = found;
        break;
      }
    }

    let initRow = null;
    let lastUnlockRow = null;
    let lastIntAppRow = null;
    let isLulusState = false;
    let prevRowObj = null;
    let lastByBidang = {};

    let validStartSer = null;
    let finalApproveSer = null;
    let rejectCount = 0;
    let revisionCount = 0;
    let verifSlaDays = 0;
    let rekananSlaDays = 0;
    let internalSlaDays = 0;

    const vendorFirstSer = ds[0]._ser;

    for (let i = 0; i < ds.length; i++) {
      const r = ds[i];
      const seqNo = cleanLogs.length + 1;
      const act = String(r['Tipe Acitivity'] || r['Tipe Activity'] || '').trim();
      const bidang = getBidang(act);
      const st = Number(r['Status']);
      const bl = Number(r['By Login']);
      const ser = r._ser;
      if (ser > maxDatasetSerial) maxDatasetSerial = ser;

      if (!isMandor && act === 'Konfirmasi Selesai' && validStartSer === null) validStartSer = ser;
      if (isMandor && act === 'Konfirmasi Selesai Mandor' && validStartSer === null) validStartSer = ser;
      const isMandorFinalApprAct = isMandor && act === 'Approve Teknik';
      const isAnyFinalApprAct = act === 'Approve Rekanan Terseleksi' || isMandorFinalApprAct;
      if (isAnyFinalApprAct && st === 1 && finalApproveSer === null) finalApproveSer = ser;

      if (st === 2) rejectCount++;
      if (act.startsWith('Konfirmasi Revisi Selesai')) revisionCount++;

      let matchObj = null;
      let cat = 'Awal Aktivitas';

      if (act === 'Konfirmasi Selesai' || act === 'Konfirmasi Selesai Mandor') {
        if (isLulusState || !prevRowObj) {
          matchObj = null;
          cat = 'Awal Aktivitas';
          if (isLulusState) {
            lastByBidang = {};
            lastUnlockRow = null;
            lastIntAppRow = null;
            isLulusState = false;
          }
        } else {
          matchObj = prevRowObj;
          cat = prevRowObj.bl === 0 ? 'SLA Rekanan' : 'Aktivitas Rekanan';
        }
        initRow = { seqNo, act, st, bl, ser };
      } else if (act.startsWith('Verifikasi ')) {
        const lb = lastByBidang[bidang];
        if (lb && !(lb.bl === 0 && initRow && initRow.ser >= lb.ser)) {
          matchObj = lb;
          cat = lb.bl === 1 ? 'SLA Verifikator' : 'Internal Review';
        } else if (initRow) {
          matchObj = initRow;
          cat = 'SLA Verifikator';
        } else if (lastUnlockRow && i > 0) {
          matchObj = lastUnlockRow;
          cat = 'Internal Review';
        } else {
          matchObj = null;
          cat = 'Awal Aktivitas';
        }
        lastByBidang[bidang] = { seqNo, act, st, bl, ser };
        if (bl === 0 && st === 1) lastIntAppRow = { seqNo, act, st, bl, ser };
      } else if (act.startsWith('Approve ') && act !== 'Approve Rekanan Terseleksi') {
        const lb = lastByBidang[bidang];
        if (lb && !(!lb.act.startsWith('Verifikasi ') && lb.bl === 0 && initRow && initRow.ser >= lb.ser)) {
          matchObj = lb;
          cat = lb.bl === 1 ? 'SLA Verifikator' : 'Internal Approval Bidang';
        } else if (initRow) {
          matchObj = initRow;
          cat = 'SLA Verifikator';
        } else {
          matchObj = null;
          cat = 'Awal Aktivitas';
        }
        lastByBidang[bidang] = { seqNo, act, st, bl, ser };
        if (bl === 0 && st === 1) lastIntAppRow = { seqNo, act, st, bl, ser };
      } else if (act.startsWith('Reject VP ')) {
        const lb = lastByBidang[bidang];
        if (lb) {
          matchObj = lb;
          cat = lb.bl === 1 ? 'SLA Verifikator' : 'Internal Review';
        } else if (prevRowObj) {
          matchObj = prevRowObj;
          cat = prevRowObj.bl === 1 ? 'SLA Verifikator' : 'Internal Review';
        }
        lastByBidang[bidang] = { seqNo, act, st, bl, ser };
      } else if (act.startsWith('Konfirmasi Revisi Selesai')) {
        const lb = lastByBidang[bidang];
        if (lb) {
          matchObj = lb;
          cat = lb.bl === 0 ? 'SLA Rekanan' : 'Aktivitas Rekanan';
        } else if (
          lastUnlockRow &&
          ((prevRowObj && lastUnlockRow.ser >= prevRowObj.ser - 1e-6) ||
            !Object.values(lastByBidang).some((x) => x.ser > lastUnlockRow.ser))
        ) {
          matchObj = lastUnlockRow;
          cat = 'SLA Rekanan';
        } else if (prevRowObj) {
          matchObj = prevRowObj;
          cat = 'Aktivitas Rekanan';
        }
        lastByBidang[bidang] = { seqNo, act, st, bl, ser };
      } else if (act === 'Approve Rekanan Terseleksi') {
        if (lastIntAppRow) {
          matchObj = lastIntAppRow;
          cat = 'SLA Final Approval';
        } else if (initRow) {
          matchObj = initRow;
          cat = 'SLA Final Approval';
        } else if (prevRowObj) {
          matchObj = prevRowObj;
          cat = 'SLA Final Approval';
        }
        if (st === 1) isLulusState = true;
      } else if (act === 'Unlock Edit Data') {
        if (isLulusState || !prevRowObj) {
          matchObj = null;
          cat = 'Awal Aktivitas';
          if (isLulusState) {
            lastByBidang = {};
            initRow = null;
            lastIntAppRow = null;
            isLulusState = false;
          }
        } else {
          matchObj = prevRowObj;
          cat = 'Internal Review';
        }
        lastUnlockRow = { seqNo, act, st, bl, ser };
      } else {
        if (act.startsWith('Reset Verifikasi') && lastByBidang[bidang]) {
          matchObj = lastByBidang[bidang];
          cat = 'Internal Review';
          lastByBidang[bidang] = { seqNo, act, st, bl, ser };
        } else if (prevRowObj) {
          matchObj = prevRowObj;
          if (bl === 1) cat = prevRowObj.bl === 0 ? 'SLA Rekanan' : 'Aktivitas Rekanan';
          else cat = 'Internal Review';
        }
      }

      const slaDays = matchObj ? Math.max(0, ser - matchObj.ser) : null;
      const slaHours = slaDays !== null ? slaDays * 24 : null;

      if (slaDays !== null) {
        if (cat === 'SLA Verifikator') verifSlaDays += slaDays;
        else if (cat === 'SLA Rekanan' || cat === 'Aktivitas Rekanan') rekananSlaDays += slaDays;
        else if (cat === 'Internal Approval Bidang' || cat === 'SLA Final Approval' || cat === 'Internal Review') {
          internalSlaDays += slaDays;
        }
      }

      const chronoGapDays = prevRowObj ? Math.max(0, ser - prevRowObj.ser) : null;
      const chronoGapHours = chronoGapDays !== null ? chronoGapDays * 24 : null;
      const cumulativeDays = Math.max(0, ser - vendorFirstSer);

      // Final Approval* unification (Revisi 1): DRT + Mandor Approve Teknik + Reject VP
      // Duration for Reject VP uses immPrev (chronoGapDays) rather than stale per-bidang pairing
      const isRejectVp = act.startsWith('Reject VP ');
      const isFinalApproval = isAnyFinalApprAct || isRejectVp ? 1 : 0;
      const finalApprovalDays = isRejectVp ? chronoGapDays : isAnyFinalApprAct ? slaDays : null;
      const isFaOutlier = isRejectVp && chronoGapDays !== null && chronoGapDays > 180 ? 1 : 0;

      const dt = serialToDateParts(ser);
      const pairedDt = matchObj ? serialToDateParts(matchObj.ser) : null;

      cleanLogs.push({
        seqNo,
        logId: Number(r['ID']) || 0,
        idVendor: idV,
        namaPerusahaan: g.comp || `(Vendor ${idV})`,
        tipeRekanan,
        divisi,
        message: String(r['Message'] || ''),
        status: st,
        hasilStatus: getStatusLabel(st),
        messageBy: String(r['Message_by'] || ''),
        serialDate: ser,
        waktuIso: dt ? dt.iso : '',
        waktuDisplay: dt ? dt.display : '',
        periodeBulan: dt ? dt.yearMonth : '',
        triwulan: dt ? dt.triwulan : '',
        kelompokWaktu: ser >= SERIAL_2026_OCT ? 'Oktober 2026 - Sekarang' : 'Sebelum Oktober 2026',
        periode3: getPeriode3(ser),
        tipeSubModul: String(r['Tipe Sub Modul'] || ''),
        tipeActivity: act,
        bidang,
        dariModul: String(r['Dari Modul'] || ''),
        byLogin: bl,
        aktorLogin: bl === 0 ? 'Internal / Verifikator' : 'Vendor / Rekanan',
        pairedPrevAct: matchObj ? matchObj.act : '-',
        pairedPrevWaktu: pairedDt ? pairedDt.display : '',
        slaHours,
        slaDays,
        kategoriAktor: cat,
        chronoPrevAct: prevRowObj ? prevRowObj.act : '-',
        chronoGapHours,
        chronoGapDays,
        cumulativeDays,
        isFinalApproval,
        isFaOutlier,
        finalApprovalDays,
      });

      prevRowObj = { seqNo, act, st, bl, ser };
    }

    const lastRow = ds[ds.length - 1];
    const lastAct = String(lastRow['Tipe Acitivity'] || lastRow['Tipe Activity'] || '').trim();
    const lastSt = Number(lastRow['Status']);
    const lastBl = Number(lastRow['By Login']);

    const isDrtLulus = lastAct === 'Approve Rekanan Terseleksi' && lastSt === 1;
    const isDmLulus = isMandor && lastAct === 'Approve Teknik' && lastSt === 1;

    let tindakLanjut = 'Revisi di Rekanan';
    if (isDrtLulus || isDmLulus) {
      tindakLanjut = 'Lulus Terseleksi';
    } else if (lastBl === 1 || (lastBl === 0 && lastSt === 1 && lastAct !== 'Unlock Edit Data')) {
      tindakLanjut = 'Antrean di Verifikator';
    }

    const kodePosisi = isDrtLulus ? 'DRT' : isDmLulus ? 'DM' : isMandor ? 'DCM' : 'DCR';

    const startDt = serialToDateParts(ds[0]._ser);
    const endDt = serialToDateParts(lastRow._ser);
    const durDays = Math.max(0, lastRow._ser - ds[0]._ser);
    const approvedDt = tindakLanjut === 'Lulus Terseleksi' ? serialToDateParts(lastRow._ser) : null;

    cleanVendors.push({
      idVendor: idV,
      namaPerusahaan: g.comp || `(Vendor ${idV})`,
      tipeRekanan,
      divisi,
      totalLogs: ds.length,
      startSerial: ds[0]._ser,
      endSerial: lastRow._ser,
      startIso: startDt ? startDt.iso : '',
      endIso: endDt ? endDt.iso : '',
      startMonth: startDt ? startDt.yearMonth : '',
      endMonth: endDt ? endDt.yearMonth : '',
      durDays,
      durHours: durDays * 24,
      firstAct: String(ds[0]['Tipe Acitivity'] || ds[0]['Tipe Activity'] || '').trim(),
      lastAct,
      lastStatus: lastSt,
      lastByLogin: lastBl,
      statusKelulusan: tindakLanjut === 'Lulus Terseleksi' ? 'Lulus Terseleksi' : 'Dalam Proses / Revisi',
      tindakLanjut,
      kodePosisi,
      cleanPassDurDays:
        validStartSer !== null && finalApproveSer !== null && finalApproveSer >= validStartSer
          ? finalApproveSer - validStartSer
          : null,
      hasValidStart: validStartSer !== null ? 1 : 0,
      rejectCount,
      revisionCount,
      verifSlaDays,
      rekananSlaDays,
      internalSlaDays,
      agingDays: 0,
      approvedQuarter: approvedDt ? approvedDt.triwulan : '',
      approvedPeriod3: tindakLanjut === 'Lulus Terseleksi' ? getPeriode3(lastRow._ser) : '',
    });
  }

  for (const v of cleanVendors) {
    v.agingDays = v.tindakLanjut === 'Lulus Terseleksi' ? 0 : Math.max(0, maxDatasetSerial - v.endSerial);
  }

  return {
    meta: {
      exportTimestamp,
      rawRows: rawRows.length,
      dummyIdsRemoved: dummyIdsSeen.size,
      dummyRowsRemoved,
      vendors2024Excluded,
      rows2024Excluded,
      duplicatesRemoved: dupRemoved,
      cleanVendors: cleanVendors.length,
      cleanLogs: cleanLogs.length,
      maxDatasetSerial,
      maxDatasetDate: serialToDateParts(maxDatasetSerial)?.display || '',
    },
    vendors: cleanVendors,
    logs: cleanLogs,
  };
}

export function calcStatList(arr) {
  if (!arr.length) return { count: 0, avgDays: null, medianDays: null, p90Days: null, maxDays: null };
  const s = [...arr].sort((a, b) => a - b);
  const sum = s.reduce((x, y) => x + y, 0);
  const pct = (p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
  return {
    count: s.length,
    avgDays: sum / s.length,
    medianDays: pct(0.5),
    p90Days: pct(0.9),
    maxDays: s[s.length - 1],
  };
}

export function isFinalApprovalLogRow(l) {
  const act = String(l.tipe_activity ?? l.tipeActivity ?? '');
  const tipe = String(l.tipe_rekanan ?? l.tipeRekanan ?? '');
  if (l.is_final_approval === 1 || l.isFinalApproval === 1) return true;
  if (act === 'Approve Rekanan Terseleksi') return true;
  if (tipe === 'Mandor' && act === 'Approve Teknik') return true;
  if (act.startsWith('Reject VP ')) return true;
  return false;
}

export function getFinalApprovalDaysRow(l) {
  const precomputed = l.final_approval_days ?? l.finalApprovalDays;
  if (precomputed !== undefined && precomputed !== null) return Number(precomputed);
  const act = String(l.tipe_activity ?? l.tipeActivity ?? '');
  const val = act.startsWith('Reject VP ') ? (l.chrono_gap_days ?? l.chronoGapDays) : (l.sla_days ?? l.slaDays);
  return val !== undefined && val !== null ? Number(val) : null;
}

export function isFaOutlierLogRow(l) {
  if (l.is_fa_outlier === 1 || l.isFaOutlier === 1) return true;
  const act = String(l.tipe_activity ?? l.tipeActivity ?? '');
  if (!act.startsWith('Reject VP ')) return false;
  const d = getFinalApprovalDaysRow(l);
  return d !== null && d > 180;
}

export function computeDaftarToApproveSummary(vendors) {
  const vList = vendors || [];
  const buLulus = [];
  const buKonfLulus = [];
  const mdLulus = [];
  const mdKonfLulus = [];
  let buDrt = 0;
  let mdDrt = 0;
  let mdDm = 0;

  for (const v of vList) {
    const tindak = v.tindak_lanjut ?? v.tindakLanjut;
    if (tindak !== 'Lulus Terseleksi') continue;
    const tipe = v.tipe_rekanan ?? v.tipeRekanan;
    const firstAct = v.first_act ?? v.firstAct;
    const lastAct = v.last_act ?? v.lastAct;
    const durDays = Number(v.dur_days ?? v.durDays ?? 0);
    const cleanPass = v.clean_pass_dur_days ?? v.cleanPassDurDays;

    if (tipe === 'Badan Usaha') {
      buDrt++;
      buLulus.push(durDays);
      if (firstAct === 'Konfirmasi Selesai' && cleanPass !== null && cleanPass !== undefined) {
        buKonfLulus.push(Number(cleanPass));
      }
    } else if (tipe === 'Mandor') {
      if (lastAct === 'Approve Rekanan Terseleksi') mdDrt++;
      else mdDm++;
      mdLulus.push(durDays);
      if (firstAct === 'Konfirmasi Selesai Mandor' && cleanPass !== null && cleanPass !== undefined) {
        mdKonfLulus.push(Number(cleanPass));
      }
    }
  }

  return {
    totalLulus: buLulus.length + mdLulus.length,
    totalLulusBU: buLulus.length,
    totalLulusMandor: mdLulus.length,
    buDrt,
    mdDrt,
    mdDm,
    buKonf: calcStatList(buKonfLulus),
    buAll: calcStatList(buLulus),
    mandorKonf: calcStatList(mdKonfLulus),
    mandorAll: calcStatList(mdLulus),
  };
}

function intervalCrossesWeekend(endSerial, slaDays) {
  if (slaDays === null || slaDays === undefined) return false;
  const startDay = Math.floor(endSerial - slaDays);
  const endDay = Math.floor(endSerial);
  for (let d = startDay; d <= endDay; d++) {
    const dow = new Date((d - 25569) * 86400 * 1000).getUTCDay();
    if (dow === 0 || dow === 6) return true;
  }
  return false;
}

/**
 * Compute deep-dive diagnostics explaining Final Approval* SLA (unified DRT + Mandor Approve Teknik + Reject VP),
 * including outlier exclusion toggles (2 dormant 2025 Reject VP cases), approver handover, weekend impact, and 3-period trend.
 */
export function computeFinalApprovalDiagnostic(faLogs, options = {}) {
  const { includeOutliers = false } = options;
  const allFaRaw = (faLogs || []).filter(isFinalApprovalLogRow);
  const outlierLogs = allFaRaw
    .filter(isFaOutlierLogRow)
    .map((l) => ({
      idVendor: l.id_vendor ?? l.idVendor,
      namaPerusahaan: l.nama_perusahaan ?? l.namaPerusahaan,
      tipeActivity: l.tipe_activity ?? l.tipeActivity,
      slaDays: getFinalApprovalDaysRow(l),
      waktuDisplay: l.waktu_display ?? l.waktuDisplay,
      messageBy: l.message_by ?? l.messageBy,
      chronoPrevAct: l.chrono_prev_act ?? l.chronoPrevAct ?? '-',
      pairedPrevAct: l.paired_prev_act ?? l.pairedPrevAct ?? '-',
      pairedPrevWaktu: l.paired_prev_waktu ?? l.pairedPrevWaktu ?? '',
    }))
    .sort((a, b) => (b.slaDays || 0) - (a.slaDays || 0));

  const summarizeBucket = (rows) => {
    const paired = rows
      .map((l) => ({ l, d: getFinalApprovalDaysRow(l) }))
      .filter((x) => x.d !== null && x.d !== undefined);
    const dAll = paired.map((x) => x.d);
    const dAppr = paired.filter((x) => Number(x.l.status) === 1).map((x) => x.d);
    const dRej = paired.filter((x) => Number(x.l.status) === 2).map((x) => x.d);
    const dBefore = paired.filter((x) => (x.l.kelompok_waktu ?? x.l.kelompokWaktu) === 'Sebelum Oktober 2026').map((x) => x.d);
    const dAfter = paired.filter((x) => (x.l.kelompok_waktu ?? x.l.kelompokWaktu) === 'Oktober 2026 - Sekarang').map((x) => x.d);
    const apprCount = rows.filter((l) => Number(l.status) === 1).length;
    const rejCount = rows.filter((l) => Number(l.status) === 2).length;
    const under1Count = dAll.filter((d) => d <= 1).length;
    const stAll = calcStatList(dAll);
    return {
      totalLogs: rows.length,
      pairedCount: paired.length,
      approveCount: apprCount,
      rejectCount: rejCount,
      approveRate: rows.length ? apprCount / rows.length : null,
      under1DayRate: dAll.length ? under1Count / dAll.length : null,
      overall: stAll,
      beforeStats: calcStatList(dBefore),
      afterStats: calcStatList(dAfter),
      approveStats: calcStatList(dAppr),
      rejectStats: calcStatList(dRej),
      period3: ['Periode 1', 'Periode 2', 'Periode 3'].map((p3) => ({
        periode: p3,
        ...calcStatList(paired.filter((x) => (x.l.periode_3 ?? x.l.periode3) === p3).map((x) => x.d)),
      })),
    };
  };

  const curatedLogs = allFaRaw.filter((l) => !isFaOutlierLogRow(l));
  const activePool = includeOutliers ? allFaRaw : curatedLogs;

  const curatedSummary = summarizeBucket(curatedLogs);
  const rawWithOutliersSummary = summarizeBucket(allFaRaw);
  const activeSummary = includeOutliers ? rawWithOutliersSummary : curatedSummary;

  const valid = activePool
    .map((l) => ({ ...l, _metricDays: getFinalApprovalDaysRow(l) }))
    .filter((l) => l._metricDays !== null && l._metricDays !== undefined);
  const beforeLogs = valid.filter((l) => (l.kelompok_waktu ?? l.kelompokWaktu) === 'Sebelum Oktober 2026');
  const afterLogs = valid.filter((l) => (l.kelompok_waktu ?? l.kelompokWaktu) === 'Oktober 2026 - Sekarang');

  // Component breakdown across all 3197 raw (DRT, Mandor Approve Teknik, Reject VP Valid, Reject VP Outliers)
  const componentDefs = [
    {
      id: 'drt_bu_mandor',
      label: 'Approve Rekanan Terseleksi (DRT)',
      match: (l) => (l.tipe_activity ?? l.tipeActivity) === 'Approve Rekanan Terseleksi',
    },
    {
      id: 'dm_mandor',
      label: 'Approve Teknik Mandor (DM)',
      match: (l) => (l.tipe_rekanan ?? l.tipeRekanan) === 'Mandor' && (l.tipe_activity ?? l.tipeActivity) === 'Approve Teknik',
    },
    {
      id: 'reject_vp_valid',
      label: 'Reject VP Valid (ImmPrev)',
      match: (l) => String(l.tipe_activity ?? l.tipeActivity).startsWith('Reject VP ') && !isFaOutlierLogRow(l),
    },
    {
      id: 'reject_vp_outlier',
      label: 'Reject VP Anomali 2025 (Dikeluarkan*)',
      match: (l) => isFaOutlierLogRow(l),
    },
  ];
  const byComponent = componentDefs.map((cd) => {
    const rows = allFaRaw.filter(cd.match);
    const days = rows.map(getFinalApprovalDaysRow).filter((d) => d !== null && d !== undefined);
    const st = calcStatList(days);
    return {
      id: cd.id,
      label: cd.label,
      totalLogs: rows.length,
      approveCount: rows.filter((r) => Number(r.status) === 1).length,
      rejectCount: rows.filter((r) => Number(r.status) === 2).length,
      ...st,
    };
  });

  // 1. Per-Approver comparison (Before Oct vs Oct+)
  const approverMap = new Map();
  for (const l of valid) {
    const id = l.message_by ?? l.messageBy ?? '(Kosong)';
    const key = id || '(Kosong)';
    if (!approverMap.has(key)) {
      approverMap.set(key, { approverId: key, before: [], after: [], approveCount: 0, rejectCount: 0 });
    }
    const bucket = approverMap.get(key);
    if ((l.kelompok_waktu ?? l.kelompokWaktu) === 'Sebelum Oktober 2026') bucket.before.push(l._metricDays);
    else bucket.after.push(l._metricDays);
    if (Number(l.status) === 1) bucket.approveCount++;
    else if (Number(l.status) === 2) bucket.rejectCount++;
  }
  const byApprover = [...approverMap.values()]
    .map((a) => {
      const sb = calcStatList(a.before);
      const sa = calcStatList(a.after);
      return {
        approverId: a.approverId,
        countBefore: sb.count,
        avgBefore: sb.avgDays,
        medianBefore: sb.medianDays,
        countAfter: sa.count,
        avgAfter: sa.avgDays,
        medianAfter: sa.medianDays,
        approveCount: a.approveCount,
        rejectCount: a.rejectCount,
        totalCount: sb.count + sa.count,
      };
    })
    .sort((a, b) => b.totalCount - a.totalCount)
    .slice(0, 12);

  // 2. 3 Sub-periods (showing exact May/Jun approver transition)
  const subSlices = [
    { id: 'early', label: 'Jan 2025 – Apr 2026', match: (m) => m < '2026-05' },
    { id: 'mid', label: 'Mei 2026 – Sep 2026', match: (m) => m >= '2026-05' && m < '2026-10' },
    { id: 'oct', label: 'Okt 2026 – Skrg', match: (m) => m >= '2026-10' },
  ];
  const subPeriods = subSlices.map((sl) => {
    const rows = valid.filter((l) => sl.match(l.periode_bulan ?? l.periodeBulan));
    const st = calcStatList(rows.map((r) => r._metricDays));
    const userCounts = new Map();
    for (const r of rows) {
      const u = (r.message_by ?? r.messageBy) || '-';
      userCounts.set(u, (userCounts.get(u) || 0) + 1);
    }
    const topUser = [...userCounts.entries()].sort((a, b) => b[1] - a[1])[0] || null;
    return {
      id: sl.id,
      label: sl.label,
      ...st,
      dominantApprover: topUser ? topUser[0] : '-',
      dominantShare: topUser && rows.length ? topUser[1] / rows.length : 0,
    };
  });

  // 3. Oct+ Breakdown: Weekend crossing & Preceding workflow stage
  const weekdayDurs = [];
  const weekendDurs = [];
  const fromApproveDurs = [];
  const fromVerifDurs = [];
  const beforeApproveCount = beforeLogs.filter((l) => String(l.paired_prev_act ?? l.pairedPrevAct ?? '').startsWith('Approve ')).length;
  const beforeVerifCount = beforeLogs.filter((l) => String(l.paired_prev_act ?? l.pairedPrevAct ?? '').startsWith('Verifikasi ')).length;

  for (const l of afterLogs) {
    const ser = Number(l.serial_date ?? l.serialDate ?? 0);
    if (intervalCrossesWeekend(ser, l._metricDays)) weekendDurs.push(l._metricDays);
    else weekdayDurs.push(l._metricDays);

    const prev = String(l.paired_prev_act ?? l.pairedPrevAct ?? '');
    if (prev.startsWith('Approve ')) fromApproveDurs.push(l._metricDays);
    else if (prev.startsWith('Verifikasi ')) fromVerifDurs.push(l._metricDays);
  }

  // 4. Top 5 slowest Final Approval cases in Oct+
  const topOutliersOct = [...afterLogs]
    .sort((a, b) => b._metricDays - a._metricDays)
    .slice(0, 5)
    .map((l) => ({
      idVendor: l.id_vendor ?? l.idVendor,
      namaPerusahaan: l.nama_perusahaan ?? l.namaPerusahaan,
      tipeActivity: l.tipe_activity ?? l.tipeActivity,
      hasilStatus: l.hasil_status ?? l.hasilStatus ?? getStatusLabel(Number(l.status)),
      slaDays: l._metricDays,
      slaHours: l._metricDays * 24,
      waktuDisplay: l.waktu_display ?? l.waktuDisplay,
      messageBy: l.message_by ?? l.messageBy,
      pairedPrevAct: String(l.tipe_activity ?? l.tipeActivity).startsWith('Reject VP ')
        ? (l.chrono_prev_act ?? l.chronoPrevAct ?? '-')
        : (l.paired_prev_act ?? l.pairedPrevAct ?? '-'),
      pairedPrevWaktu: l.paired_prev_waktu ?? l.pairedPrevWaktu ?? '',
    }));

  return {
    includeOutliers,
    beforeStats: activeSummary.beforeStats,
    afterStats: activeSummary.afterStats,
    overallStats: activeSummary.overall,
    approveStats: activeSummary.approveStats,
    rejectStats: activeSummary.rejectStats,
    totalLogs: activeSummary.totalLogs,
    approveRate: activeSummary.approveRate,
    under1DayRate: activeSummary.under1DayRate,
    curatedSummary,
    rawWithOutliersSummary,
    outlierLogs,
    byComponent,
    byApprover,
    subPeriods,
    period3Stats: activeSummary.period3,
    octBreakdown: {
      weekdayOnly: calcStatList(weekdayDurs),
      crossWeekend: calcStatList(weekendDurs),
      fromApproveBidang: calcStatList(fromApproveDurs),
      fromVerifikasi: calcStatList(fromVerifDurs),
      beforeApproveCount,
      beforeVerifCount,
    },
    topOutliersOct,
  };
}

/**
 * Compute all dynamic evidence datasets answering critical FGD Q&A questions
 * aligned with Section Revisi 1 (DRT & DM recognition, unified Final Approval* 3.195*,
 * 2 dormant Reject VP outlier exclusions, Opsi A post-FA revisions, Daftar s.d. Approve,
 * HK Circle status codes, CQSMS timeline, Mean vs Median/P90, Parallel vs Wall-Clock, Auto-Drop).
 */
export function computeFgdDefenseData(vendors, logs, meta = {}) {
  const vList = vendors || [];
  const lList = logs || [];

  // 1. Data Curation Waterfall (104.227 -> 63.722)
  const rawRows = Number(meta.rawRows || lList.length);
  const rows2024 = Number(meta.rows2024Excluded || 0);
  const vendors2024 = Number(meta.vendors2024Excluded || 0);
  const dummyRows = Number(meta.dummyRowsRemoved || 0);
  const dummyIds = Number(meta.dummyIdsRemoved || 0);
  const dupRows = Number(meta.duplicatesRemoved || 0);
  const cleanLogsCount = Number(meta.cleanLogs || lList.length);

  const curationWaterfall = [
    { step: 'Data Mentah Excel', rows: rawRows, note: 'Total baris file history registrasi', tone: 'neutral' },
    { step: 'Filter Mulai 2024', rows: -rows2024, note: `${vendors2024} rekanan registrasi < Jan 2025`, tone: 'amber' },
    { step: 'ID Dummy / Test', rows: -dummyRows, note: `${dummyIds} ID akun uji coba internal`, tone: 'rose' },
    { step: 'Duplikat Menit', rows: -dupRows, note: 'Log ganda pada menit, aktivitas & status sama', tone: 'cobalt' },
    { step: 'Data Bersih 2025+', rows: cleanLogsCount, note: `${vList.length} rekanan unik aktif dianalisis`, tone: 'emerald' },
  ];

  // 2. Badan Usaha vs Mandor Status Deconstruction (Revisi 1: DRT & DM recognized)
  const buildTypeSplit = (tipe) => {
    const sub = vList.filter((v) => v.tipe_rekanan === tipe);
    const lulus = sub.filter((v) => v.tindak_lanjut === 'Lulus Terseleksi').length;
    const drt = sub.filter((v) => v.last_act === 'Approve Rekanan Terseleksi' && Number(v.last_status) === 1).length;
    const dm = tipe === 'Mandor' ? lulus - drt : 0;
    const antreanVerif = sub.filter((v) => v.tindak_lanjut === 'Antrean di Verifikator').length;
    const revisiRekanan = sub.filter((v) => v.tindak_lanjut === 'Revisi di Rekanan').length;
    return {
      tipe,
      total: sub.length,
      lulus,
      drt,
      dm,
      antreanVerif,
      revisiRekanan,
      lulusRate: sub.length ? lulus / sub.length : 0,
      antreanRate: sub.length ? antreanVerif / sub.length : 0,
      revisiRate: sub.length ? revisiRekanan / sub.length : 0,
    };
  };
  const typeSplit = [buildTypeSplit('Badan Usaha'), buildTypeSplit('Mandor')];

  const mandorQueueMap = new Map();
  for (const v of vList) {
    if (v.tipe_rekanan === 'Mandor' && v.tindak_lanjut === 'Antrean di Verifikator') {
      mandorQueueMap.set(v.last_act, (mandorQueueMap.get(v.last_act) || 0) + 1);
    }
  }
  const mandorQueueBreakdown = [...mandorQueueMap.entries()]
    .map(([lastAct, count]) => ({ lastAct, count }))
    .sort((a, b) => b.count - a.count);

  const buQueueMap = new Map();
  for (const v of vList) {
    if (v.tipe_rekanan === 'Badan Usaha' && v.tindak_lanjut === 'Antrean di Verifikator') {
      buQueueMap.set(v.last_act, (buQueueMap.get(v.last_act) || 0) + 1);
    }
  }
  const buQueueBreakdown = [...buQueueMap.entries()]
    .map(([lastAct, count]) => ({ lastAct, count }))
    .sort((a, b) => b.count - a.count);

  // 3. Unified Final Approval* Reconciliation + DRT/DM & Opsi A post-FA revisions
  const vendorById = new Map(vList.map((v) => [v.id_vendor, v]));
  const faPerVendor = new Map();
  let totalFaLogsDrt = 0;
  for (const l of lList) {
    if (l.tipe_activity === 'Approve Rekanan Terseleksi') {
      totalFaLogsDrt++;
      faPerVendor.set(l.id_vendor, (faPerVendor.get(l.id_vendor) || 0) + 1);
    }
  }
  const uniqueVendorsEverApproved = faPerVendor.size;
  let multiApprovedVendorsCount = 0;
  let extraReapprovalLogs = 0;
  const reapprovedExamples = [];
  const revertedAfterApproved = [];

  for (const [idV, cnt] of faPerVendor.entries()) {
    const v = vendorById.get(idV);
    if (cnt > 1) {
      multiApprovedVendorsCount++;
      extraReapprovalLogs += cnt - 1;
      if (v) {
        reapprovedExamples.push({
          idVendor: idV,
          namaPerusahaan: v.nama_perusahaan,
          faCount: cnt,
          tindakLanjut: v.tindak_lanjut,
          lastAct: v.last_act,
        });
      }
    }
    if (v && v.last_act !== 'Approve Rekanan Terseleksi') {
      revertedAfterApproved.push({
        idVendor: idV,
        namaPerusahaan: v.nama_perusahaan,
        faCount: cnt,
        tindakLanjut: v.tindak_lanjut,
        lastAct: v.last_act,
      });
    }
  }
  reapprovedExamples.sort((a, b) => b.faCount - a.faCount);

  const faDiagCurated = computeFinalApprovalDiagnostic(lList, { includeOutliers: false });
  const faDiagRaw = computeFinalApprovalDiagnostic(lList, { includeOutliers: true });

  // Opsi A Post-Final-Approval vendor revisions (27 cases: paired after Reject VP or Mandor Approve Teknik St=2)
  const mandorPostRejectRevDays = [];
  const vpPostRejectRevDays = [];
  const vpRevByBidang = { Teknik: [], Keuangan: [], Legal: [], BIM: [] };
  for (const l of lList) {
    if (!String(l.tipe_activity || '').startsWith('Konfirmasi Revisi Selesai') || l.sla_days == null) continue;
    const prevAct = String(l.paired_prev_act || '');
    if (prevAct.startsWith('Reject VP ')) {
      vpPostRejectRevDays.push(l.sla_days);
      if (vpRevByBidang[l.bidang]) vpRevByBidang[l.bidang].push(l.sla_days);
    } else if (l.tipe_rekanan === 'Mandor' && prevAct === 'Approve Teknik') {
      // Strictly check paired previous Approve Teknik was a rejection where possible via chrono/bidang flow
      mandorPostRejectRevDays.push(l.sla_days);
    }
  }
  // Refine exact sequential Reject -> Revisi match for Mandor Approve Teknik (St=2) & Reject VP (St=2)
  const logsByV = new Map();
  for (const l of lList) {
    if (!logsByV.has(l.id_vendor)) logsByV.set(l.id_vendor, []);
    logsByV.get(l.id_vendor).push(l);
  }
  const exactPostVpDays = [];
  const exactPostVpBidang = new Map();
  const exactPostMandorDays = [];
  for (const vl of logsByV.values()) {
    vl.sort((a, b) => (a.serial_date - b.serial_date) || ((a.seq_no || 0) - (b.seq_no || 0)));
    const activeVpByBidang = new Map();
    let pendingMandorRej = null;
    for (const row of vl) {
      const act = String(row.tipe_activity || '');
      if (act.startsWith('Reject VP ')) {
        activeVpByBidang.set(row.bidang, row.serial_date);
      } else if (row.tipe_rekanan === 'Mandor' && act === 'Approve Teknik' && Number(row.status) === 2) {
        pendingMandorRej = row.serial_date;
      } else if (act.startsWith('Konfirmasi Revisi Selesai')) {
        if (activeVpByBidang.has(row.bidang)) {
          const prevSer = activeVpByBidang.get(row.bidang);
          const d = Math.max(0, row.serial_date - prevSer);
          exactPostVpDays.push(d);
          if (!exactPostVpBidang.has(row.bidang)) exactPostVpBidang.set(row.bidang, []);
          exactPostVpBidang.get(row.bidang).push(d);
          activeVpByBidang.delete(row.bidang);
        } else if (pendingMandorRej !== null && row.bidang === 'Teknik') {
          exactPostMandorDays.push(Math.max(0, row.serial_date - pendingMandorRej));
          pendingMandorRej = null;
        }
      } else if (
        act.startsWith('Verifikasi ') ||
        act.startsWith('Approve ') ||
        act.startsWith('Reset Verifikasi')
      ) {
        activeVpByBidang.delete(row.bidang);
        if (row.bidang === 'Teknik') pendingMandorRej = null;
      }
    }
  }
  const allPostFaRevDays = [...exactPostVpDays, ...exactPostMandorDays];
  const postFaRevisions = {
    totalCount: allPostFaRevDays.length,
    ...calcStatList(allPostFaRevDays),
    vpCount: exactPostVpDays.length,
    vpStats: calcStatList(exactPostVpDays),
    vpByBidang: [...exactPostVpBidang.entries()].map(([bidang, arr]) => ({ bidang, ...calcStatList(arr) })),
    mandorCount: exactPostMandorDays.length,
    mandorStats: calcStatList(exactPostMandorDays),
  };

  const mandorApprTekLogs = lList.filter((l) => l.tipe_rekanan === 'Mandor' && l.tipe_activity === 'Approve Teknik');
  const mandorRejLogs = mandorApprTekLogs.filter((l) => Number(l.status) === 2);
  const rejectVpValidLogs = lList.filter((l) => String(l.tipe_activity || '').startsWith('Reject VP ') && !isFaOutlierLogRow(l));
  const rejectVpAllLogs = lList.filter((l) => String(l.tipe_activity || '').startsWith('Reject VP '));

  const currentDrtVendors = vList.filter((v) => v.last_act === 'Approve Rekanan Terseleksi' && Number(v.last_status) === 1).length;
  const currentDmVendors = vList.filter((v) => v.tipe_rekanan === 'Mandor' && v.last_act === 'Approve Teknik' && Number(v.last_status) === 1).length;

  const faReconciliation = {
    totalFaLogs: totalFaLogsDrt,
    uniqueVendorsEverApproved,
    currentLulusVendors: currentDrtVendors + currentDmVendors,
    currentDrtVendors,
    currentDmVendors,
    multiApprovedVendorsCount,
    extraReapprovalLogs,
    revertedCount: revertedAfterApproved.length,
    reapprovedExamples: reapprovedExamples.slice(0, 6),
    revertedAfterApproved,
    unifiedCuratedLogs: faDiagCurated.totalLogs,
    unifiedRawLogs: faDiagRaw.totalLogs,
    outliersExcludedCount: faDiagCurated.outlierLogs.length,
    outlierLogs: faDiagCurated.outlierLogs,
    mandorApproveTeknikLogs: mandorApprTekLogs.length,
    mandorApproveTeknikApprove: mandorApprTekLogs.filter((l) => Number(l.status) === 1).length,
    mandorApproveTeknikReject: mandorRejLogs.length,
    rejectVpValidCount: rejectVpValidLogs.length,
    rejectVpAllCount: rejectVpAllLogs.length,
    totalFinalRejectionsCurated: rejectVpValidLogs.length + mandorRejLogs.length,
    totalFinalRejectionsRaw: rejectVpAllLogs.length + mandorRejLogs.length,
    unifiedApproveRate: faDiagCurated.approveRate,
    unifiedOverallAvg: faDiagCurated.overallStats.avgDays,
    unifiedOverallMedian: faDiagCurated.overallStats.medianDays,
    unifiedUnder1DayRate: faDiagCurated.under1DayRate,
    unifiedBeforeAvg: faDiagCurated.beforeStats.avgDays,
    unifiedAfterAvg: faDiagCurated.afterStats.avgDays,
    unifiedAfterAvgWithOutliers: faDiagRaw.afterStats.avgDays,
    unifiedApprAvg: faDiagCurated.approveStats.avgDays,
    unifiedRejAvg: faDiagCurated.rejectStats.avgDays,
    unifiedRejMedian: faDiagCurated.rejectStats.medianDays,
    postFaRevisions,
  };

  // 3b. Daftar s.d. Approve (Konfirmasi Selesai -> Approve) summary for BU vs Mandor
  const daftarToApproveSummary = computeDaftarToApproveSummary(vList);

  // 4. CQSMS/QHSSE Monthly Timeline (explaining why Okt+ n=0)
  const cqsmsMap = new Map();
  let cqsmsLastDate = '';
  for (const l of lList) {
    if (l.bidang !== 'CQSMS/QHSSE') continue;
    if (!cqsmsMap.has(l.periode_bulan)) {
      cqsmsMap.set(l.periode_bulan, { bulan: l.periode_bulan, totalLogs: 0, verifLogs: 0 });
    }
    const row = cqsmsMap.get(l.periode_bulan);
    row.totalLogs++;
    if (l.kategori_aktor === 'SLA Verifikator') row.verifLogs++;
    if (l.waktu_iso > cqsmsLastDate) cqsmsLastDate = l.waktu_iso;
  }
  const cqsmsTimeline = [...cqsmsMap.values()].sort((a, b) => a.bulan.localeCompare(b.bulan));

  // 5. Mean vs Median vs P75 vs P90 Distribution per Bidang (Verifikator & Revisi)
  const coreBidang = ['Keuangan', 'Legal', 'Teknik', 'BIM', 'CQSMS/QHSSE'];
  const distributionByBidang = coreBidang.map((b) => {
    const vDays = [];
    const rDays = [];
    const vAppr = [];
    const vRej = [];
    for (const l of lList) {
      if (l.bidang !== b || l.sla_days === null || l.sla_days === undefined) continue;
      if (l.kategori_aktor === 'SLA Verifikator') {
        vDays.push(l.sla_days);
        if (l.status === 1) vAppr.push(l.sla_days);
        if (l.status === 2) vRej.push(l.sla_days);
      } else if (l.kategori_aktor === 'SLA Rekanan') {
        rDays.push(l.sla_days);
      }
    }
    const vs = calcStatList(vDays);
    const rs = calcStatList(rDays);
    const vas = calcStatList(vAppr);
    const vrs = calcStatList(vRej);
    const under3Rate = vDays.length ? vDays.filter((d) => d <= 3).length / vDays.length : 0;
    const revOver100Count = rDays.filter((d) => d > 100).length;
    return {
      bidang: b,
      verifCount: vs.count,
      verifMean: vs.avgDays,
      verifMedian: vs.medianDays,
      verifP90: vs.p90Days,
      verifMax: vs.maxDays,
      verifUnder3Rate: under3Rate,
      apprMean: vas.avgDays,
      apprMedian: vas.medianDays,
      rejMean: vrs.avgDays,
      rejMedian: vrs.medianDays,
      revCount: rs.count,
      revMean: rs.avgDays,
      revMedian: rs.medianDays,
      revP90: rs.p90Days,
      revMax: rs.maxDays,
      revOver100Count,
    };
  });

  // 6. Internal Review Breakdown (1.476 logs averaging 11.6-15.1 days)
  const intRevMap = new Map();
  let totalInternalReview = 0;
  for (const l of lList) {
    if (l.kategori_aktor !== 'Internal Review') continue;
    totalInternalReview++;
    const key = `${l.tipe_activity}__${l.hasil_status}`;
    if (!intRevMap.has(key)) {
      intRevMap.set(key, { tipeActivity: l.tipe_activity, hasilStatus: l.hasil_status, bidang: l.bidang, days: [] });
    }
    if (l.sla_days !== null && l.sla_days !== undefined) intRevMap.get(key).days.push(l.sla_days);
  }
  const internalReviewBreakdown = [...intRevMap.values()]
    .map((x) => {
      const st = calcStatList(x.days);
      return {
        tipeActivity: x.tipe_activity || x.tipeActivity,
        hasilStatus: x.hasil_status || x.hasilStatus,
        bidang: x.bidang,
        count: x.days.length,
        avgDays: st.avgDays,
        medianDays: st.medianDays,
        maxDays: st.maxDays,
      };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // 7. Parallel Sum vs Wall-Clock Calendar Duration for Extreme Cases + Extreme Mandors (Slide 6: DRT/DCR/DM/DCM)
  const buExtremePool = vList.filter((v) => v.tipe_rekanan === 'Badan Usaha' && v.total_logs >= 7);
  const topActiveBu = [...buExtremePool]
    .filter((v) => v.tindak_lanjut !== 'Lulus Terseleksi')
    .sort((a, b) => b.dur_days - a.dur_days)
    .slice(0, 1);
  const topApprovedBu = [...buExtremePool]
    .filter((v) => v.tindak_lanjut === 'Lulus Terseleksi' && v.first_act === 'Konfirmasi Selesai')
    .sort((a, b) => b.dur_days - a.dur_days)
    .slice(0, 5);
  const extremeVendors = [...topActiveBu, ...topApprovedBu]
    .sort((a, b) => b.dur_days - a.dur_days)
    .map((v) => ({
      idVendor: v.id_vendor,
      namaPerusahaan: v.nama_perusahaan,
      tindakLanjut: v.tindak_lanjut,
      kodePosisi: v.kode_posisi || (v.tindak_lanjut === 'Lulus Terseleksi' ? 'DRT' : 'DCR'),
      wallClockDays: v.dur_days,
      parallelVerifDays: v.verif_sla_days,
      parallelRekananDays: v.rekanan_sla_days,
      parallelInternalDays: v.internal_sla_days,
      parallelTotalDays: v.verif_sla_days + v.rekanan_sla_days + v.internal_sla_days,
      overlapRatio:
        v.dur_days > 0 ? (v.verif_sla_days + v.rekanan_sla_days + v.internal_sla_days) / v.dur_days : 1,
      rejectCount: v.reject_count,
      revisionCount: v.revision_count,
    }));

  const mandorExtremePool = vList.filter((v) => v.tipe_rekanan === 'Mandor' && v.first_act === 'Konfirmasi Selesai Mandor');
  const extremeMandors = [...mandorExtremePool]
    .sort((a, b) => b.dur_days - a.dur_days)
    .slice(0, 5)
    .map((v) => ({
      idVendor: v.id_vendor,
      namaPerusahaan: v.nama_perusahaan,
      tindakLanjut: v.tindak_lanjut,
      kodePosisi:
        v.kode_posisi ||
        (v.last_act === 'Approve Rekanan Terseleksi' && Number(v.last_status) === 1
          ? 'DRT'
          : v.last_act === 'Approve Teknik' && Number(v.last_status) === 1
          ? 'DM'
          : 'DCM'),
      lastAct: v.last_act,
      wallClockDays: v.dur_days,
      totalLogs: v.total_logs,
      rejectCount: v.reject_count,
      revisionCount: v.revision_count,
    }));

  // 8. Interactive Auto-Drop Policy Simulator (14, 30, 60, 90, 180 days)
  const activeRevVendors = vList.filter((v) => v.tindak_lanjut === 'Revisi di Rekanan');
  const allRevLogDays = lList
    .filter((l) => l.kategori_aktor === 'SLA Rekanan' && l.sla_days !== null && l.sla_days !== undefined)
    .map((l) => l.sla_days);
  const baselineRevAvg = calcStatList(allRevLogDays).avgDays || 0;
  const approvedCycles = vList.filter((v) => v.tindak_lanjut === 'Lulus Terseleksi').map((v) => v.dur_days);
  const baselineApprovedCycleAvg = calcStatList(approvedCycles).avgDays || 0;

  const autoDropScenarios = [14, 30, 60, 90, 180].map((capDays) => {
    const droppedActiveVendors = activeRevVendors.filter((v) => v.aging_days > capDays).length;
    const remainingActiveVendors = activeRevVendors.length - droppedActiveVendors;
    const revWithinCap = allRevLogDays.filter((d) => d <= capDays);
    const revOverCapCount = allRevLogDays.length - revWithinCap.length;
    const projectedRevAvg = calcStatList(revWithinCap).avgDays || 0;
    const cappedCycles = approvedCycles.map((d) => Math.min(d, capDays * 2));
    return {
      capDays,
      totalActiveRev: activeRevVendors.length,
      droppedActiveVendors,
      droppedShare: activeRevVendors.length ? droppedActiveVendors / activeRevVendors.length : 0,
      remainingActiveVendors,
      revOverCapCount,
      revOverCapShare: allRevLogDays.length ? revOverCapCount / allRevLogDays.length : 0,
      baselineRevAvg,
      projectedRevAvg,
      revReductionDays: baselineRevAvg - projectedRevAvg,
      baselineApprovedCycleAvg,
      projectedCappedCycleAvg: calcStatList(cappedCycles).avgDays || 0,
    };
  });

  // 9. Historical Spikes Attribution (Q3 2025 Keuangan, Q1 2026 Legal, Q2 2026 Revisi)
  const spikeMonths = ['2025-08', '2026-01', '2026-03', '2026-05', '2026-06'];
  const historicalSpikes = spikeMonths.map((bulan) => {
    const mLogs = lList.filter((l) => l.periode_bulan === bulan && l.sla_days !== null);
    const verifAll = mLogs.filter((l) => l.kategori_aktor === 'SLA Verifikator');
    const rekAll = mLogs.filter((l) => l.kategori_aktor === 'SLA Rekanan');
    const bidangVerifAvg = coreBidang
      .map((b) => {
        const arr = verifAll.filter((l) => l.bidang === b).map((l) => l.sla_days);
        return { bidang: b, count: arr.length, avgDays: calcStatList(arr).avgDays };
      })
      .filter((x) => x.count > 0)
      .sort((a, b) => (b.avgDays || 0) - (a.avgDays || 0));
    return {
      bulan,
      verifAvg: calcStatList(verifAll.map((l) => l.sla_days)).avgDays,
      rekAvg: calcStatList(rekAll.map((l) => l.sla_days)).avgDays,
      topDriverBidang: bidangVerifAvg[0]?.bidang || '-',
      topDriverAvg: bidangVerifAvg[0]?.avgDays || null,
      topDriverCount: bidangVerifAvg[0]?.count || 0,
    };
  });

  return {
    curationWaterfall,
    typeSplit,
    mandorQueueBreakdown,
    buQueueBreakdown,
    faReconciliation,
    daftarToApproveSummary,
    cqsmsSummary: {
      totalLogs: cqsmsTimeline.reduce((s, x) => s + x.totalLogs, 0),
      lastDate: cqsmsLastDate,
      timeline: cqsmsTimeline,
    },
    distributionByBidang,
    internalReviewSummary: {
      totalLogs: totalInternalReview,
      breakdown: internalReviewBreakdown,
    },
    extremeVendors,
    extremeMandors,
    autoDropScenarios,
    historicalSpikes,
  };
}
