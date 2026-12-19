// Mirrors backend/app/thresholds.py. Both are tested against shared/threshold_vectors.json.
// The SERVER re-computes severity; this copy exists so the offline phone can warn instantly.

export function classifyBP(sys, dia, t) {
  const bp = t.blood_pressure, r = bp.valid_range;
  if (!(sys >= r.systolic_min && sys <= r.systolic_max && dia >= r.diastolic_min && dia <= r.diastolic_max)) return 'INVALID';
  const { critical_high: ch, warning_high: wh, critical_low: cl } = bp;
  if (sys >= ch.systolic_gte || dia >= ch.diastolic_gte) return 'CRITICAL_HIGH';
  if (sys < cl.systolic_lt || dia < cl.diastolic_lt) return 'CRITICAL_LOW';
  if (sys >= wh.systolic_gte || dia >= wh.diastolic_gte) return 'WARNING_HIGH';
  return 'NORMAL';
}

export function classifyGlucose(mgdl, context, t) {
  const g = t.glucose_mgdl;
  if (!(mgdl >= g.valid_range.min && mgdl <= g.valid_range.max)) return 'INVALID';
  if (mgdl < g.critical_low_lt) return 'CRITICAL_LOW';
  if (mgdl > g.critical_high_any_time_gt) return 'CRITICAL_HIGH';
  if (context === 'FASTING') {
    if (mgdl > g.fasting.critical_high_gt) return 'CRITICAL_HIGH';
    return mgdl > g.fasting.warning_high_gt ? 'WARNING_HIGH' : 'NORMAL';
  }
  if (context === 'AFTER_MEAL_2H') return mgdl > g.postprandial_2h.warning_high_gt ? 'WARNING_HIGH' : 'NORMAL';
  return mgdl > g.unknown_context_warning_high_gt ? 'WARNING_HIGH' : 'NORMAL';
}
