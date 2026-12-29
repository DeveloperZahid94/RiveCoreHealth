export interface Place { lat: number; lng: number; accuracy: number }

/** Where this device is, asked once. null: refused, not there without https, or not found in time. */
export const findPlace = () => new Promise<Place | null>((done) => {
  if (!('geolocation' in navigator)) return done(null);
  navigator.geolocation.getCurrentPosition(
    ({ coords: c }) => done({ lat: Number(c.latitude.toFixed(5)), lng: Number(c.longitude.toFixed(5)), accuracy: Math.round(c.accuracy) }),
    () => done(null), { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 });
});
