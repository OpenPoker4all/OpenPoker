// The trailer on /openpoker: a poster with one button. Nothing is downloaded until the visitor presses it.
const film = document.querySelector('.film');
const video = film.querySelector('video'), button = film.querySelector('button');

function showPoster() {
  video.controls = false;
  film.classList.remove('playing');
}

button.addEventListener('click', () => {
  film.classList.add('playing');
  video.controls = true;
  video.focus({ preventScroll: true });
  // A browser may refuse to start it. Its own controls are then on screen, so the visitor can.
  video.play().catch((error) => console.info('The trailer did not start by itself:', error.message));
});
video.addEventListener('ended', () => {
  if (document.fullscreenElement === video) document.exitFullscreen();
  showPoster();
  video.load(); // brings the poster back
  if (document.activeElement === video) button.focus({ preventScroll: true });
});

// Without this script the video keeps the browser's own controls.
button.hidden = false;
showPoster();
