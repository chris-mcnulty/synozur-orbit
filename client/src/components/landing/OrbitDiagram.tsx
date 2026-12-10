/**
 * Hero visual: the five product areas orbiting one shared core (your market
 * and your brand). Each satellite links to its section further down the page.
 */
import { Gem } from "lucide-react";
import { PRODUCT_AREAS } from "./landing-content";

export function OrbitDiagram() {
  const n = PRODUCT_AREAS.length;
  return (
    <div className="relative mx-auto aspect-square w-[80%] max-w-[460px] sm:w-full">
      {/* Rings */}
      <div className="absolute inset-[6%] rounded-full border border-primary/20" />
      <div className="absolute inset-[22%] rounded-full border border-dashed border-primary/25 motion-safe:animate-[spin_90s_linear_infinite]" />
      <div className="absolute inset-[36%] rounded-full bg-primary/10 blur-2xl" />

      {/* Core */}
      <div className="absolute left-1/2 top-1/2 flex h-[30%] w-[30%] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border border-primary/40 bg-background/80 text-center shadow-[0_0_60px_-10px] shadow-primary/50 backdrop-blur">
        <Gem className="mb-1 h-6 w-6 text-primary" />
        <p className="text-[11px] font-semibold leading-tight sm:text-xs">Your market<br />&amp; brand</p>
      </div>

      {/* Satellites */}
      {PRODUCT_AREAS.map((area, i) => {
        const angle = (i / n) * 2 * Math.PI - Math.PI / 2;
        const r = 44; // % from centre, sits on the outer ring
        const left = 50 + r * Math.cos(angle);
        const top = 50 + r * Math.sin(angle);
        return (
          <a
            key={area.id}
            href={`#area-${area.id}`}
            className="group absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1.5"
            style={{ left: `${left}%`, top: `${top}%` }}
            data-testid={`link-orbit-${area.id}`}
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-primary/70 text-white shadow-lg shadow-primary/30 transition-transform group-hover:scale-110 sm:h-14 sm:w-14">
              <area.icon className="h-6 w-6" />
            </span>
            <span className="max-w-[6.5rem] text-center leading-tight sm:max-w-none sm:whitespace-nowrap rounded-full bg-background/80 px-2 py-0.5 text-[11px] font-medium backdrop-blur sm:text-xs">
              {area.name}
            </span>
          </a>
        );
      })}
    </div>
  );
}
