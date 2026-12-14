// Human controls only. All positions, directions and speeds here are Q8.
import { Q, clamp, distance, length, vector } from '../simulation/math.mjs';
import { nearest, goalY } from './state.mjs';
import { laneClearance, passTarget } from '../ai/team.mjs';

export function selectPlayer(s, team, input, previous) {
  const id = s.selected[team], current = s.players[id], b = s.ball;
  const owner = s.players[b.owner];
  if (input.switch && !previous.switch) {
    s.manualUntil[team] = s.tick + 60;
    return nearest(s, team, id);
  }
  if (!s.config.auto || s.tick < s.manualUntil[team]) return id;
  if (owner?.team === team) return owner.keeper ? id : owner.id;
  if (current.charge || current.pending) return id;
  // Let the receiver run onto the pass. Don't hand control to an unrelated
  // midfielder as the ball crosses their area, or cut off shot aftertouch.
  if (!owner && b.last === team && b.flight) {
    if (b.kind === 'pass' && b.receiver >= 0) return input.assist && !input.x && !input.y ? b.receiver : id;
    if (b.kind !== 'pass' && b.flight > 30) return id;
  }
  if (input.fire || s.tick % 6) return id;
  const next = nearest(s, team);
  const gap = distance(current, b);
  return gap > 92 * Q && distance(s.players[next], b) + 42 * Q < gap ? next : id;
}

// Holding assist without a direction pursues a loose ball or opponent.
// With a direction the player always steers. Possession turns assist into a walk.
export function movement(s, p, input) {
  const b = s.ball, owner = s.players[b.owner];
  const dx = input.x * Q, dy = input.y * Q;
  const magnitude = Math.min(Q, length(dx, dy));
  if (input.assist && !magnitude && owner?.team !== p.team &&
      !(b.kicker === p.id && b.immunity)) {
    const lead = clamp(Math.trunc(distance(p, b) / (10 * Q)), 0, 9);
    const [x, y] = vector(b.x + b.vx * lead - p.x, b.y + b.vy * lead - p.y, Q);
    return { x, y, pace: Q };
  }
  const [x, y] = vector(dx, dy, Q);
  const walk = input.assist && b.owner === p.id;
  return { x, y, pace: walk ? Math.trunc(magnitude / 2) : magnitude };
}

// A pointed pass favours the indicated lane. With no direction use the
// normal space/pressure calculation. The renderer uses the same choice.
export function passReceiver(s, p, x, y) {
  if (!x && !y) return passTarget(s, p);
  const [fx, fy] = vector(x * Q, y * Q, Q);
  let best = null, score = -Infinity;
  for (const mate of s.players) {
    if (mate.team !== p.team || mate.keeper || mate.id === p.id) continue;
    const d = distance(p, mate);
    if (d < 28 * Q || d > (s.config.indoor ? 310 : 440) * Q) continue;
    const alignment = Math.trunc(((mate.x - p.x) * fx + (mate.y - p.y) * fy) / d);
    if (alignment < Q / 2) continue;
    const lane = Math.min(24, laneClearance(s, p, mate, p.team));
    const value = alignment * 4 + lane * 7 - Math.trunc(d / Q);
    if (value > score) { best = mate; score = value; }
  }
  return best || passTarget(s, p, fx / Q, fy / Q);
}

// A small horizontal deviation while running straight should still aim centrally.
export const shotSide = x => Math.abs(x) < .25 ? 0 : Math.sign(x);

export function shotAim(s, p, input) {
  if (!input.assist) return null;
  return { x: s.w / 2 + shotSide(input.x) * 46 * Q, y: goalY(s, p.team) };
}
