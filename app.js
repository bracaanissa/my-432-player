// ---------- 1. Grab the pieces of the page ----------
const $ = (id) => document.getElementById(id);
const audio = $("audio");
const playButton = $("play");
const seek = $("seek");

// Playing at this speed lowers a 440Hz song to 432Hz
const SPEED_432 = 432 / 440;

let db;               // the saved library
let songs = [];       // every song, in memory
let currentId = null; // the song that is loaded
let currentUrl = null;

// ---------- 2. Saving songs in the browser (IndexedDB) ----------
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("my-432-player", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("songs", { keyPath: "id", autoIncrement: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Runs one action (add, put, delete, getAll) on the saved songs
function store(action, value) {
  return new Promise((resolve, reject) => {
    const mode = action === "getAll" ? "readonly" : "readwrite";
    const transaction = db.transaction("songs", mode);
    const request = transaction.objectStore("songs")[action](value);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

// ---------- 3. Showing the song list ----------
// Each song gets one of these color blends. Change or add your own!
const AURAS = [
  ["#7a5cff", "#19c3b2", "#ff6f9f"],
  ["#e0476f", "#ff9e5e", "#7b3fe4"],
  ["#1673d6", "#3fe0c5", "#8f5bff"],
  ["#c13fb0", "#5a7dff", "#ffb36b"],
  ["#0f9d8a", "#b6e36a", "#2f6bff"],
  ["#f0713c", "#ffd166", "#d93a8c"],
];
const auraFor = (song) => AURAS[song.id % AURAS.length];

// Gives an element three colors, such as --c1, --c2 and --c3
function setColors(element, prefix, colors) {
  colors.forEach((color, i) => element.style.setProperty(`--${prefix}${i + 1}`, color));
}

function visibleSongs() {
  const words = $("search").value.trim().toLowerCase();
  return songs.filter((song) => song.title.toLowerCase().includes(words));
}

function makeButton(text, className, onClick) {
  const button = document.createElement("button");
  button.textContent = text;
  button.className = className;
  button.addEventListener("click", onClick);
  return button;
}

function showSongs() {
  const list = $("song-list");
  list.replaceChildren();

  for (const song of visibleSongs()) {
    const row = document.createElement("li");
    if (song.id === currentId) row.className = "playing";

    const title = makeButton("", "song-title", () => playSong(song.id));
    const name = document.createElement("span");
    name.textContent = song.title;
    title.append(name);
    setColors(title, "s", auraFor(song));

    const shift = makeButton(song.shift ? "432: on" : "432: off", "shift", () => toggleShift(song));
    shift.setAttribute("aria-pressed", String(song.shift));
    const remove = makeButton("×", "remove", () => removeSong(song));
    remove.setAttribute("aria-label", `Remove ${song.title}`);

    row.append(title, shift, remove);
    list.append(row);
  }

  if (songs.length === 0) {
    $("message").textContent = "No songs yet. Tap Add songs to begin.";
  } else if (visibleSongs().length === 0) {
    $("message").textContent = "No songs match your search.";
  } else {
    $("message").textContent = "";
  }
}

// ---------- 4. Adding, changing and removing songs ----------
$("file-input").addEventListener("change", async (event) => {
  const files = [...event.target.files];
  event.target.value = "";
  let problem = "";

  for (const file of files) {
    const song = {
      title: file.name.replace(/\.[^.]+$/, ""), // file name without .mp3
      file: file,
      shift: false, // off, because your files are already 432Hz
    };
    try {
      song.id = await store("add", song);
      songs.push(song);
    } catch (error) {
      console.error(error);
      problem = `Couldn't save "${song.title}". Your device may be out of space.`;
      break;
    }
  }
  showSongs();
  if (problem) $("message").textContent = problem;
});

async function toggleShift(song) {
  song.shift = !song.shift;
  if (song.id === currentId) applySpeed(song);
  showSongs();
  await store("put", song);
}

async function removeSong(song) {
  if (!confirm(`Remove "${song.title}" from the app?`)) return;
  await store("delete", song.id);
  songs = songs.filter((other) => other.id !== song.id);
  if (song.id === currentId) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    currentId = null;
    showPlaying(false);
    $("now-playing").textContent = "Nothing playing";
    seek.value = 0;
    $("current-time").textContent = "0:00";
    $("total-time").textContent = "0:00";
  }
  showSongs();
}

// ---------- 5. Playing music ----------
function applySpeed(song) {
  // Let the pitch drop with the speed, instead of the browser correcting it
  audio.preservesPitch = false;
  audio.webkitPreservesPitch = false;
  const speed = song.shift ? SPEED_432 : 1;
  audio.defaultPlaybackRate = speed;
  audio.playbackRate = speed;
}

async function playSong(id) {
  const song = songs.find((item) => item.id === id);
  if (!song) return;

  currentId = id;
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  currentUrl = URL.createObjectURL(song.file);
  audio.src = currentUrl;
  applySpeed(song);
  $("now-playing").textContent = song.title;
  setColors(document.body, "c", auraFor(song)); // the background melts into this song
  showSongs();

  // Shows the title on the phone's lock screen
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: song.title });
  }

  try {
    await audio.play();
  } catch (error) {
    // AbortError only means another song was picked quickly
    if (error.name !== "AbortError") {
      console.error(error);
      $("message").textContent = `Couldn't play "${song.title}". Try an MP3 version.`;
    }
  }
}

function skip(step) {
  if (songs.length === 0) return;
  const index = songs.findIndex((song) => song.id === currentId);
  const start = index === -1 && step < 0 ? 0 : index;
  playSong(songs[(start + step + songs.length) % songs.length].id);
}

function togglePlay() {
  if (currentId === null) skip(1);
  else if (audio.paused) audio.play().catch(console.error);
  else audio.pause();
}

playButton.addEventListener("click", togglePlay);
$("next").addEventListener("click", () => skip(1));
$("prev").addEventListener("click", () => skip(-1));
$("search").addEventListener("input", showSongs);

// Swaps the play/pause icon and starts or stops the glowing circle
function showPlaying(playing) {
  document.body.classList.toggle("is-playing", playing);
  playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
}
audio.addEventListener("play", () => showPlaying(true));
audio.addEventListener("pause", () => showPlaying(false));
audio.addEventListener("ended", () => skip(1));

if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("nexttrack", () => skip(1));
  navigator.mediaSession.setActionHandler("previoustrack", () => skip(-1));
}

// ---------- 6. The time slider ----------
function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

audio.addEventListener("timeupdate", () => {
  if (!Number.isFinite(audio.duration)) return;
  seek.value = (audio.currentTime / audio.duration) * 100;
  $("current-time").textContent = formatTime(audio.currentTime);
  $("total-time").textContent = formatTime(audio.duration);
});

seek.addEventListener("input", () => {
  if (Number.isFinite(audio.duration)) {
    audio.currentTime = (seek.value / 100) * audio.duration;
  }
});

// ---------- Volume ----------
// iPhones and iPads only allow volume changes with the side buttons,
// so the slider stays hidden there.
const isAppleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function showVolume() {
  const level = audio.muted ? 0 : Math.round(audio.volume * 100);
  $("volume").value = level;
  $("volume").style.setProperty("--level", `${level}%`);
  $("mute").setAttribute("aria-pressed", String(level === 0));
}

if (!isAppleMobile) {
  $("volume-row").hidden = false;
  try {
    const saved = localStorage.getItem("volume"); // remembered from last time
    if (saved !== null) audio.volume = Math.min(1, Math.max(0, Number(saved) || 0));
  } catch { /* storage is blocked, so start at full volume */ }

  $("volume").addEventListener("input", () => {
    audio.muted = false;
    audio.volume = $("volume").value / 100;
    try { localStorage.setItem("volume", audio.volume); } catch { /* not saved */ }
  });
  $("mute").addEventListener("click", () => {
    if (audio.volume === 0) {
      audio.muted = false;
      audio.volume = 0.5;
    } else {
      audio.muted = !audio.muted;
    }
  });
  audio.addEventListener("volumechange", showVolume);
  showVolume();
}

// ---------- 7. Start the app ----------
async function start() {
  try {
    db = await openDatabase();
    songs = await store("getAll");
    showSongs();
  } catch (error) {
    console.error(error);
    $("message").textContent = "Couldn't open your library. Private browsing can block it.";
  }
}

start();

// ---------- 8. Working offline on your phone ----------
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(console.error);
}
// Asks the browser not to clear your songs when space runs low
navigator.storage?.persist?.().catch(console.error);
