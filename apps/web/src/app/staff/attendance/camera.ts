import { ChangeDetectionStrategy, Component, type ElementRef, inject, OnDestroy, output, signal, viewChild } from '@angular/core';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DOCUMENT } from '@angular/common';

/** A picture from the camera in front. The camera is on only while this is on the screen, and nothing is sent from here. */
@Component({
  selector: 'rc-camera',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="frame">
      <video #video (loadeddata)="state.set('live')" autoplay muted playsinline [hidden]="state() !== 'live'" [attr.aria-label]="'staff.check.camera' | t"></video>
      @if (picture(); as p) {<img [src]="p" [alt]="'staff.check.yourPicture' | t" />}
      @if (state() === 'wait') {<p role="status">{{ 'staff.check.cameraWait' | t }}</p>}
      @if (state() === 'none') {<p role="status"><rc-icon name="camera" />{{ 'staff.check.noCamera' | t }}</p>}
    </div>
    @if (state() === 'live') {<button type="button" class="rc-btn" (click)="take()"><rc-icon name="camera" />{{ 'staff.check.take' | t }}</button>}
    @if (state() === 'taken') {<button type="button" class="rc-btn" (click)="again()"><rc-icon name="repeat" />{{ 'staff.check.again' | t }}</button>}
    @if (state() === 'none') {<button type="button" class="rc-btn" (click)="start()">{{ 'staff.check.tryCamera' | t }}</button>}
  `,
  styles: `
    :host { display: grid; justify-items: center; gap: var(--rc-space-3); }
    .frame { display: grid; place-items: center; overflow: hidden; inline-size: min(15rem, 100%); aspect-ratio: 1; border-radius: 50%; background: var(--rc-surface-sunken); color: var(--rc-text-muted); text-align: center; }
    video, img { inline-size: 100%; block-size: 100%; object-fit: cover; scale: -1 1; } /* as in a mirror */
    p { display: grid; justify-items: center; gap: var(--rc-space-2); padding: var(--rc-space-6); }
  `,
})
export class Camera implements OnDestroy {
  /** null: taken again, or no camera. */
  readonly taken = output<Blob | null>();
  private readonly document = inject(DOCUMENT);
  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  protected readonly state = signal<'wait' | 'live' | 'taken' | 'none'>('wait');
  protected readonly picture = signal('');
  private stream?: MediaStream;
  private gone = false;

  constructor() {
    void Promise.resolve().then(() => this.start());
  }
  ngOnDestroy(): void {
    this.gone = true;
    this.stop();
    URL.revokeObjectURL(this.picture());
  }
  protected async start(): Promise<void> {
    this.state.set('wait');
    try {
      // Not there without https, and refused when the person said no.
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } }, audio: false });
      if (this.gone) return stream.getTracks().forEach((t) => t.stop());
      this.stream = stream;
      this.video().nativeElement.srcObject = stream;
    } catch {
      if (!this.gone) this.state.set('none');
    }
  }
  protected take(): void {
    const v = this.video().nativeElement, side = Math.min(v.videoWidth, v.videoHeight), canvas = this.document.createElement('canvas');
    if (!side) return;
    canvas.width = canvas.height = Math.min(side, 480); // enough to know the person
    canvas.getContext('2d')?.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob || this.gone) return;
      this.stop();
      this.picture.set(URL.createObjectURL(blob));
      this.state.set('taken');
      this.taken.emit(blob);
    }, 'image/jpeg', 0.8);
  }
  protected again(): void {
    URL.revokeObjectURL(this.picture());
    this.picture.set('');
    this.taken.emit(null);
    void this.start();
  }
  private stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = undefined;
  }
}
