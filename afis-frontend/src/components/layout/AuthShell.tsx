import { ReactNode } from "react";
import { motion } from "framer-motion";
import { NetworkMap } from "@/components/shared/NetworkMap";

/**
 * Same two-panel layout as the Sign In page (network map left, form right), for the
 * account-recovery pages.
 */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="flex min-h-svh dark">
      <div className="hidden lg:flex lg:w-[60%] relative bg-background overflow-hidden">
        <div className="absolute inset-0">
          <NetworkMap dark animated showLabels />
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-background/80 via-transparent to-background/40" />
        <div className="relative z-10 flex flex-col justify-end p-12">
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
            <div className="flex items-center gap-2 mb-4">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-medium">
                AFIS 2.0 • Autonomous Freight Platform
              </span>
            </div>
            <h1 className="text-4xl font-bold text-foreground leading-tight">
              Autonomous Freight<br />Intelligence System
            </h1>
            <p className="mt-3 text-muted-foreground text-sm max-w-md">
              AI-driven railway logistics platform for autonomous network orchestration and freight optimization.
            </p>
          </motion.div>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-8 bg-card">
        <motion.div
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.5, ease: [0.2, 0, 0, 1] }}
          className="w-full max-w-md space-y-7"
        >
          <div>
            <h2 className="text-2xl font-bold text-card-foreground">{title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
          </div>
          {children}
        </motion.div>
      </div>
    </div>
  );
}

/** Input styling used on the Sign In page. */
export const AUTH_INPUT_CLASS =
  "pl-10 text-muted-foreground placeholder:text-muted-foreground/50 selection:bg-primary/30 selection:text-muted-foreground autofill:shadow-[inset_0_0_0px_1000px_hsl(var(--background))] autofill:[-webkit-text-fill-color:hsl(var(--muted-foreground))] [color-scheme:dark]";
