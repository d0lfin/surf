import { DAY, HOUR, localDay, midnight } from './dates.js';

// Keep the source's hourly axis (:30 in Sri Lanka). Use neighbours across
// midnight, and merge flat tops/bottoms caused by centimetre rounding.
export function seaLevels(ocean) {
  const values = ocean?.hourly?.sea_level_height_msl;
  if (!values) return () => ({ points: [], turns: [] });
  const start = Date.parse(ocean.hourly.time[0] + 'Z');
  const points = values.map((level, i) => ({ at: start + i * HOUR, level }));
  const turns = [];
  for (let i = 1; i < values.length - 1; i++) {
    const before = values[i - 1],
      level = values[i];
    let last = i;
    while (last + 1 < values.length && values[last + 1] === level) last++;
    const after = values[last + 1];
    if ([before, level, after].every(Number.isFinite) && (level - before) * (level - after) > 0)
      turns.push({ at: start + ((i + last) / 2) * HOUR, level, high: level > before });
    i = last;
  }
  return time => {
    const day = midnight(localDay(time));
    return {
      points: points.filter(p => p.at >= day - HOUR && p.at <= day + DAY + HOUR),
      turns: turns.filter(p => p.at >= day && p.at < day + DAY),
    };
  };
}
