let engineContext;
const sound = document.getElementById("sound");
try {
  sound.checked = localStorage.getItem("park-engine-sound") !== "off";
} catch {
  sound.checked = true;
}
sound.addEventListener("change", () => {
  try {
    localStorage.setItem("park-engine-sound", sound.checked ? "on" : "off");
  } catch {
    // The checkbox still works for the current page.
  }
});

export function prepareAudio() {
  const Context = window.AudioContext ?? window.webkitAudioContext;
  if (!sound.checked || !Context) return;
  try {
    engineContext ??= new Context();
    return engineContext.resume().then(() => engineContext).catch(() => undefined);
  } catch {
    return undefined;
  }
}

export function playEngine(context, starting) {
  if (!context || !sound.checked || context.state !== "running") return () => {};
  const time = context.currentTime;
  const duration = starting ? 1.55 : 1;
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(starting ? 160 : 290, time);
  filter.frequency.exponentialRampToValueAtTime(starting ? 610 : 85, time + duration);
  const volume = context.createGain();
  volume.gain.setValueAtTime(0.001, time);
  volume.gain.exponentialRampToValueAtTime(0.24, time + 0.13);
  volume.gain.exponentialRampToValueAtTime(0.11, time + duration * 0.5);
  volume.gain.exponentialRampToValueAtTime(0.001, time + duration);
  filter.connect(volume).connect(context.destination);

  for (const [type, multiplier] of [["sawtooth", 1], ["triangle", 2.03]]) {
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime((starting ? 25 : 62) * multiplier, time);
    oscillator.frequency.exponentialRampToValueAtTime((starting ? 47 : 33) * multiplier, time + 0.45);
    oscillator.frequency.exponentialRampToValueAtTime((starting ? 81 : 18) * multiplier, time + duration);
    oscillator.connect(filter);
    oscillator.start(time);
    oscillator.stop(time + duration);
    oscillator.addEventListener("ended", () => oscillator.disconnect(), {once: true});
  }
  return () => {
    volume.disconnect();
    filter.disconnect();
  };
}
