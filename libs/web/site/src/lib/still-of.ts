/** A picture of a moment near the start of a video, made by this browser. Null when it cannot play the file: then the page shows it without one. */
export async function stillOf(file: File): Promise<Blob | null> {
  const film = document.createElement('video'), address = URL.createObjectURL(file);
  const when = (event: string) => new Promise<void>((done, fail) => { film.addEventListener(event, () => done(), { once: true }); film.addEventListener('error', () => fail(new Error(event)), { once: true }); setTimeout(() => fail(new Error('slow')), 8000); });
  try {
    film.muted = true; film.playsInline = true; film.preload = 'auto';
    const ready = when('loadeddata');
    film.src = address;
    await ready;
    const there = when('seeked');
    film.currentTime = Math.min(1, (film.duration || 0) / 3);
    await there;
    const scale = Math.min(1, 1280 / Math.max(film.videoWidth, film.videoHeight)), canvas = document.createElement('canvas');
    canvas.width = Math.round(film.videoWidth * scale); canvas.height = Math.round(film.videoHeight * scale);
    if (!canvas.width) return null;
    canvas.getContext('2d')?.drawImage(film, 0, 0, canvas.width, canvas.height);
    return await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.88));
  } catch {
    return null;
  } finally {
    film.removeAttribute('src'); film.load(); URL.revokeObjectURL(address);
  }
}
