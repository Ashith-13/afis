import { execSync } from 'child_process';
import os from 'os';

export const checkDiskSpace = async (): Promise<{
  healthy: boolean;
  totalGB: number;
  freeGB: number;
  usedPercent: number;
  thresholdPercent: number;
  error?: string;
}> => {
  try {
    // Check root filesystem
    const dfOutput = execSync('df -k /', { encoding: 'utf-8' });
    const lines = dfOutput.trim().split('\n');
    if (lines.length < 2) {
      throw new Error('Unexpected df output');
    }

    const parts = lines[1].split(/\s+/);
    const totalKB = parseInt(parts[1], 10);
    const usedKB = parseInt(parts[2], 10);
    const freeKB = parseInt(parts[3], 10);

    const totalGB = totalKB / 1024 / 1024;
    const freeGB = freeKB / 1024 / 1024;
    const usedPercent = (usedKB / totalKB) * 100;

    const thresholdPercent = 85; // Alert at 85% usage

    return {
      healthy: usedPercent < thresholdPercent,
      totalGB: Math.round(totalGB * 100) / 100,
      freeGB: Math.round(freeGB * 100) / 100,
      usedPercent: Math.round(usedPercent * 100) / 100,
      thresholdPercent,
    };
  } catch (error: any) {
    return {
      healthy: false,
      totalGB: 0,
      freeGB: 0,
      usedPercent: 0,
      thresholdPercent: 85,
      error: error.message,
    };
  }
};

export const checkMemoryHealth = (): {
  healthy: boolean;
  totalGB: number;
  freeGB: number;
  usedPercent: number;
  heapUsedMB: number;
  heapTotalMB: number;
  thresholdPercent: number;
} => {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const usedPercent = (usedMem / totalMem) * 100;

  const heapUsed = process.memoryUsage().heapUsed;
  const heapTotal = process.memoryUsage().heapTotal;
  const heapUsedPercent = (heapUsed / heapTotal) * 100;

  const thresholdPercent = 85;

  return {
    healthy: usedPercent < thresholdPercent && heapUsedPercent < 90,
    totalGB: Math.round((totalMem / 1024 / 1024 / 1024) * 100) / 100,
    freeGB: Math.round((freeMem / 1024 / 1024 / 1024) * 100) / 100,
    usedPercent: Math.round(usedPercent * 100) / 100,
    heapUsedMB: Math.round(heapUsed / 1024 / 1024 * 100) / 100,
    heapTotalMB: Math.round(heapTotal / 1024 / 1024 * 100) / 100,
    thresholdPercent,
  };
};

export const checkCPUHealth = (): {
  healthy: boolean;
  loadAverage: number[];
  cpus: number;
  loadPerCPU: number;
  threshold: number;
} => {
  const loadAvg = os.loadavg();
  const cpus = os.cpus().length;
  const loadPerCPU = loadAvg[0] / cpus; // 1-minute load average per CPU
  const threshold = 2.0; // Alert if 1-min load > 2x CPU count

  return {
    healthy: loadPerCPU < threshold,
    loadAverage: loadAvg.map(l => Math.round(l * 100) / 100),
    cpus,
    loadPerCPU: Math.round(loadPerCPU * 100) / 100,
    threshold,
  };
};

export const getSystemInfo = () => {
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    nodeVersion: process.version,
    uptime: process.uptime(),
    pid: process.pid,
    cwd: process.cwd(),
  };
};