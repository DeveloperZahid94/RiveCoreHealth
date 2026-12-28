import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, effect, type ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { Motion } from './motion';
import type { SceneName, Stage } from './stage';

/** Still pictures were taken at these moments, so the moving picture takes over without a jump. */
const START: Partial<Record<SceneName, number>> = { hero: 6, scan: 3 };

/**
 * A 3D scene. First a still picture, which is all that a phone saving data or without WebGL gets.
 * The 3D code (three.js) is loaded when the scene comes near, and rests while it is out of sight.
 */
/** Is there a graphics chip? Without one the processor draws the 3D and the page stands still meanwhile: then the still pictures stay. Asked once. */
let answer: boolean | undefined;
function fast(): boolean {
  if (answer !== undefined) return answer;
  if (sessionStorage.getItem('rc-3d') === 'always') return (answer = true); // for tests and pictures, which have none
  const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
  // Some browsers give a context all the same: then the name of what draws tells.
  const info = gl?.getExtension('WEBGL_debug_renderer_info'), drawer = info ? String(gl?.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return (answer = !!gl && !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(drawer));
}

@Component({
  selector: 'rc-scene',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.live]': 'live()' },
  template: `
    <img [src]="'/c/site/' + name() + '.webp'" [alt]="label()" [attr.width]="width()" [attr.height]="height()" [attr.fetchpriority]="first() ? 'high' : null" [attr.loading]="first() ? null : 'lazy'" draggable="false" />
    <canvas #canvas aria-hidden="true" (pointermove)="look($event)" (pointerdown)="grab($event)" (pointerup)="held = false" (pointercancel)="held = false" (pointerleave)="held = false"></canvas>
  `,
  styles: `
    :host { position: relative; display: block; inline-size: 100%; block-size: 100%; } img, canvas { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; } img { object-fit: contain; }
    canvas { opacity: 0; touch-action: pan-y; cursor: grab; } canvas:active { cursor: grabbing; } :host(.live) canvas { opacity: 1; } :host(.live) img { opacity: 0; }
  `,
})
export class SceneView {
  readonly name = input.required<SceneName>();
  readonly label = input('');
  readonly accent = input('#ffffff');
  readonly width = input(1120);
  readonly height = input(1000);
  /** At the top of the page: loaded at once. */
  readonly first = input(false);
  protected readonly live = signal(false);
  protected held = false;
  private x = 0;
  private stage: Stage | null = null;
  private seen = false;
  private gone = false;
  private readonly motion = inject(Motion);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    const watch: { disconnect(): void }[] = [];
    afterNextRender(() => {
      const el = this.canvas().nativeElement, saver = navigator as Navigator & { connection?: { saveData?: boolean }; deviceMemory?: number };
      if (saver.connection?.saveData || (saver.deviceMemory ?? 8) <= 1 || typeof IntersectionObserver === 'undefined') return;
      if (!fast()) return;
      const near = new IntersectionObserver(([e]) => { if (e.isIntersecting) { near.disconnect(); this.whenIdle(() => void this.begin(el)); } }, { rootMargin: '400px' });
      const visible = new IntersectionObserver(([e]) => { this.seen = e.isIntersecting; this.run(); });
      const size = new ResizeObserver(() => this.stage?.resize());
      near.observe(el); visible.observe(el); size.observe(el);
      watch.push(near, visible, size);
    });
    effect(() => { this.motion.on(); this.run(); });
    inject(DestroyRef).onDestroy(() => { this.gone = true; watch.forEach((w) => w.disconnect()); this.stage?.dispose(); });
  }
  /** Shows another moment of the scene. */
  seek(t: number): void { this.stage?.seek(t); }

  private whenIdle(work: () => void): void {
    if ('requestIdleCallback' in globalThis) requestIdleCallback(work, { timeout: 2500 }); else setTimeout(work, 300);
  }
  private async begin(canvas: HTMLCanvasElement): Promise<void> {
    try {
      const { Stage: Made } = await import('./stage');
      if (this.gone) return;
      const stage = new Made(canvas, this.name(), this.accent());
      try { await stage.load(); } catch (e) { stage.dispose(); throw e; }
      if (this.gone) return stage.dispose();
      stage.weak = () => { this.live.set(false); stage.dispose(); this.stage = null; };
      stage.seek(START[this.name()] ?? 0);
      this.stage = stage;
      this.live.set(true);
      this.run();
    } catch { /* No WebGL, or no connection: the still picture stays. */ }
  }
  private run(): void {
    if (this.seen && this.motion.on()) this.stage?.play(); else this.stage?.pause();
  }
  protected grab(e: PointerEvent): void { this.held = true; this.x = e.clientX; }
  protected look(e: PointerEvent): void {
    const box = (e.target as HTMLElement).getBoundingClientRect();
    if (e.pointerType === 'mouse') this.stage?.pointer.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
    if (!this.held) return;
    this.stage?.turn((e.clientX - this.x) * 0.008);
    this.x = e.clientX;
    if (!this.motion.on()) this.stage?.draw(this.stage.time);
  }
}
