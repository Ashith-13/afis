import React, { useState } from "react";
import { GlassCard } from "@/components/shared/GlassCard";
import { 
  Info, ChevronDown, ChevronUp, Database, Cpu, 
  Workflow, BookOpen, AlertCircle, ShieldCheck, Sparkles 
} from "lucide-react";

export type DataProvenanceType = 
  | "External API"
  | "Database-backed"
  | "Operator-entered"
  | "Derived"
  | "Simulated"
  | "Baseline estimate"
  | "Integration pending"
  | "Ingestion not verified";

export interface FeatureExplanationProps {
  title: string;
  provenance: DataProvenanceType;
  purpose: string;
  howItWorks: string[];
  practicalExample: string;
  dataSources: string[];
  algorithmsAndTech: string[];
  operationalBenefits: string[];
  implementationStatus: string;
}

const provenanceStyles: Record<DataProvenanceType, string> = {
  "External API": "bg-sky-500/10 text-sky-400 border-sky-500/20",
  "Database-backed": "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  "Operator-entered": "bg-amber-500/10 text-amber-400 border-amber-500/20",
  "Derived": "bg-indigo-500/10 text-indigo-400 border-indigo-500/20",
  "Simulated": "bg-purple-500/10 text-purple-400 border-purple-500/20",
  "Baseline estimate": "bg-blue-500/10 text-blue-400 border-blue-500/20",
  "Integration pending": "bg-orange-500/10 text-orange-400 border-orange-500/20",
  "Ingestion not verified": "bg-rose-500/10 text-rose-400 border-rose-500/20",
};

export function FeatureExplanation({
  title,
  provenance,
  purpose,
  howItWorks,
  practicalExample,
  dataSources,
  algorithmsAndTech,
  operationalBenefits,
  implementationStatus,
}: FeatureExplanationProps) {
  const [isExpanded, setIsExpanded] = useState(true);

  return (
    <GlassCard hover={false} className="mt-8 border border-border/60 bg-card/60 backdrop-blur-md">
      {/* Header bar */}
      <div 
        onClick={() => setIsExpanded(!isExpanded)}
        className="flex items-center justify-between cursor-pointer select-none pb-2"
      >
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 rounded-lg bg-primary/10 text-primary">
            <Info className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-card-foreground">
                How This Feature Works: {title}
              </h3>
              <span className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full border ${provenanceStyles[provenance] || "bg-muted text-muted-foreground border-border"}`}>
                {provenance}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Technical architecture, data provenance, and operational specifications
            </p>
          </div>
        </div>
        <button 
          type="button"
          aria-label={isExpanded ? "Collapse explanation" : "Expand explanation"}
          className="text-muted-foreground hover:text-foreground transition-colors p-1"
        >
          {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
      </div>

      {isExpanded && (
        <div className="mt-4 pt-4 border-t border-border/40 space-y-4 text-xs text-muted-foreground leading-relaxed">
          {/* 1. Purpose */}
          <div>
            <span className="font-semibold text-card-foreground block mb-1 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-primary" /> Purpose
            </span>
            <p className="text-muted-foreground pl-5">{purpose}</p>
          </div>

          {/* 2. How It Works */}
          <div>
            <span className="font-semibold text-card-foreground block mb-1 flex items-center gap-1.5">
              <Workflow className="h-3.5 w-3.5 text-primary" /> How It Works (Step-by-Step)
            </span>
            <ol className="list-decimal list-outside pl-9 space-y-1">
              {howItWorks.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </div>

          {/* 3. Practical Example */}
          <div className="rounded-lg bg-muted/30 p-3 border border-border/40">
            <span className="font-semibold text-card-foreground block mb-1 flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-primary" /> Practical Example
            </span>
            <p className="text-muted-foreground pl-5 italic">{practicalExample}</p>
          </div>

          {/* 4 & 5 Grid: Data Sources and Algorithms */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg bg-card/40 p-3 border border-border/30">
              <span className="font-semibold text-card-foreground block mb-1.5 flex items-center gap-1.5">
                <Database className="h-3.5 w-3.5 text-primary" /> Data Sources & Storage
              </span>
              <ul className="list-disc list-outside pl-5 space-y-0.5">
                {dataSources.map((ds, idx) => (
                  <li key={idx}>{ds}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg bg-card/40 p-3 border border-border/30">
              <span className="font-semibold text-card-foreground block mb-1.5 flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-primary" /> Algorithms & Technology
              </span>
              <ul className="list-disc list-outside pl-5 space-y-0.5">
                {algorithmsAndTech.map((tech, idx) => (
                  <li key={idx}>{tech}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* 6. Operational Benefits */}
          <div>
            <span className="font-semibold text-card-foreground block mb-1 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" /> Operational Benefits
            </span>
            <ul className="list-disc list-outside pl-9 space-y-0.5">
              {operationalBenefits.map((benefit, idx) => (
                <li key={idx}>{benefit}</li>
              ))}
            </ul>
          </div>

          {/* 7. Data & Implementation Status */}
          <div className="rounded-lg bg-primary/5 p-3 border border-primary/20">
            <span className="font-semibold text-card-foreground block mb-1 flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 text-primary" /> Data & Implementation Status
            </span>
            <p className="text-muted-foreground pl-5">{implementationStatus}</p>
          </div>
        </div>
      )}
    </GlassCard>
  );
}
