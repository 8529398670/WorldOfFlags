// Little delight: haptics + a lightweight confetti burst. No assets, no deps.

export function haptic(pattern) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported */
  }
}

export const buzz = {
  correct: () => haptic(18),
  wrong: () => haptic([0, 40, 60, 40]),
  tap: () => haptic(8),
};

const COLORS = ['#7c8bff', '#a56bff', '#d96bff', '#34d399', '#ffce54', '#4fd1ff'];

// Burst confetti from a point (defaults to screen-center-ish above options).
export function confettiBurst(x = window.innerWidth / 2, y = window.innerHeight * 0.42) {
  const count = 18;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    const piece = document.createElement('div');
    piece.className = 'confetti';
    const angle = (Math.PI * (0.15 + Math.random() * 0.7)) * (Math.random() < 0.5 ? -1 : 1);
    const dist = 60 + Math.random() * 140;
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    piece.style.background = COLORS[i % COLORS.length];
    piece.style.setProperty('--dx', `${Math.sin(angle) * dist}px`);
    piece.style.setProperty('--dy', `${120 + Math.random() * 160}px`);
    piece.style.setProperty('--rot', `${(Math.random() * 720 - 360).toFixed(0)}deg`);
    piece.style.setProperty('--fall', `${700 + Math.random() * 500}ms`);
    piece.addEventListener('animationend', () => piece.remove(), { once: true });
    frag.append(piece);
  }
  document.body.append(frag);
}
