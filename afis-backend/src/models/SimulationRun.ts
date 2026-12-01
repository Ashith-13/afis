import mongoose, { Document, Schema } from 'mongoose';

export interface ISimulationRun extends Document {
  simulationId?: string;
  scenario: string;
  seed: number;
  inputs: Record<string, any>;
  steps: Array<Record<string, any>>;
  KPIs?: Record<string, any>;
  dataSource: string; // default "simulated"
  createdAt: Date;
  updatedAt: Date;
}

const SimulationRunSchema = new Schema<ISimulationRun>(
  {
    simulationId: { type: String, trim: true },
    scenario: { type: String, required: true, trim: true },
    seed: { type: Number, required: true },
    inputs: { type: Schema.Types.Mixed, default: {} },
    steps: [{ type: Schema.Types.Mixed }],
    KPIs: { type: Schema.Types.Mixed },
    dataSource: { type: String, default: 'simulated' },
  },
  {
    timestamps: true,
    collection: 'simulation_runs',
  }
);

SimulationRunSchema.index({ createdAt: -1 });
SimulationRunSchema.index({ simulationId: 1 });

export const SimulationRun = mongoose.model<ISimulationRun>('SimulationRun', SimulationRunSchema);
export default SimulationRun;
