import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import env from '../config/env';

interface CertificateInfo {
  subject: string;
  issuer: string;
  validFrom: Date;
  validTo: Date;
  daysUntilExpiry: number;
  isExpired: boolean;
  isExpiringSoon: boolean;
  san?: string[];
}

export const checkCertificateExpiry = async (): Promise<{
  healthy: boolean;
  certificates: CertificateInfo[];
  soonestExpiryDays: number;
  error?: string;
}> => {
  const certificates: CertificateInfo[] = [];
  let soonestExpiryDays = Infinity;

  try {
    // Check certificates in common locations
    const certPaths = [
      '/etc/ssl/certs',
      '/etc/nginx/ssl',
      '/etc/letsencrypt/live',
      env.SSL_CERT_DIR,
      env.TLS_CERT_FILE ? path.dirname(env.TLS_CERT_FILE) : null,
    ].filter(Boolean) as string[];

    for (const certDir of certPaths) {
      if (!fs.existsSync(certDir)) continue;

      const findCerts = (dir: string) => {
        const files = fs.readdirSync(dir);
        for (const file of files) {
          const fullPath = path.join(dir, file);
          const stat = fs.statSync(fullPath);
          if (stat.isDirectory()) {
            findCerts(fullPath);
          } else if (file.endsWith('.crt') || file.endsWith('.pem') || file.endsWith('.cer')) {
            try {
              const certInfo = parseCertificate(fullPath);
              if (certInfo) {
                certificates.push(certInfo);
                if (certInfo.daysUntilExpiry < soonestExpiryDays) {
                  soonestExpiryDays = certInfo.daysUntilExpiry;
                }
              }
            } catch (e) {
              // Ignore parsing errors for non-certificate files
            }
          }
        }
      };

      try {
        findCerts(certDir);
      } catch (e) {
        // Ignore permission errors
      }
    }

    // Also check if TLS cert file is specified directly
    if (env.TLS_CERT_FILE && fs.existsSync(env.TLS_CERT_FILE)) {
      const certInfo = parseCertificate(env.TLS_CERT_FILE);
      if (certInfo) {
        certificates.push(certInfo);
        if (certInfo.daysUntilExpiry < soonestExpiryDays) {
          soonestExpiryDays = certInfo.daysUntilExpiry;
        }
      }
    }

    // Remove duplicates (by subject + validTo)
    const uniqueCerts = certificates.filter(
      (cert, index, self) =>
        index === self.findIndex(c => c.subject === cert.subject && c.validTo.getTime() === cert.validTo.getTime())
    );

    const healthy = uniqueCerts.every(c => !c.isExpired && !c.isExpiringSoon);

    return {
      healthy,
      certificates: uniqueCerts,
      soonestExpiryDays: soonestExpiryDays === Infinity ? -1 : soonestExpiryDays,
    };
  } catch (error: any) {
    return {
      healthy: false,
      certificates: [],
      soonestExpiryDays: -1,
      error: error.message,
    };
  }
};

function parseCertificate(certPath: string): CertificateInfo | null {
  try {
    const certData = fs.readFileSync(certPath, 'utf-8');

    // Use openssl to parse certificate
    const output = execSync(`openssl x509 -in "${certPath}" -noout -subject -issuer -dates -ext subjectAltName 2>/dev/null`, {
      encoding: 'utf-8',
      timeout: 5000,
    });

    const subjectMatch = output.match(/subject=(.+)/);
    const issuerMatch = output.match(/issuer=(.+)/);
    const notBeforeMatch = output.match(/notBefore=(.+)/);
    const notAfterMatch = output.match(/notAfter=(.+)/);
    const sanMatch = output.match(/subjectAltName=(.+)/);

    if (!subjectMatch || !notBeforeMatch || !notAfterMatch) {
      return null;
    }

    const validFrom = new Date(notBeforeMatch[1].trim());
    const validTo = new Date(notAfterMatch[1].trim());
    const now = new Date();
    const daysUntilExpiry = Math.floor((validTo.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

    let san: string[] = [];
    if (sanMatch) {
      san = sanMatch[1].split(',').map(s => s.trim().replace(/^DNS:/, ''));
    }

    return {
      subject: subjectMatch[1].trim(),
      issuer: issuerMatch?.[1]?.trim() || 'unknown',
      validFrom,
      validTo,
      daysUntilExpiry,
      isExpired: daysUntilExpiry < 0,
      isExpiringSoon: daysUntilExpiry >= 0 && daysUntilExpiry <= 30, // Alert at 30 days
      san: san.length > 0 ? san : undefined,
    };
  } catch (error) {
    return null;
  }
}

export const checkTLSCertificate = (host: string, port: number = 443): Promise<CertificateInfo | null> => {
  return new Promise((resolve) => {
    try {
      const output = execSync(`echo | openssl s_client -connect ${host}:${port} -servername ${host} 2>/dev/null | openssl x509 -noout -subject -issuer -dates -ext subjectAltName`, {
        encoding: 'utf-8',
        timeout: 10000,
      });

      const subjectMatch = output.match(/subject=(.+)/);
      const issuerMatch = output.match(/issuer= (.+)/);
      const notBeforeMatch = output.match(/notBefore= (.+)/);
      const notAfterMatch = output.match(/notAfter= (.+)/);
      const sanMatch = output.match(/subjectAltName=(.+)/);

      if (!subjectMatch || !notBeforeMatch || !notAfterMatch) {
        resolve(null);
        return;
      }

      const validFrom = new Date(notBeforeMatch[1].trim());
      const validTo = new Date(notAfterMatch[1].trim());
      const now = new Date();
      const daysUntilExpiry = Math.floor((validTo.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

      let san: string[] = [];
      if (sanMatch) {
        san = sanMatch[1].split(',').map(s => s.trim().replace(/^DNS:/, ''));
      }

      resolve({
        subject: subjectMatch[1].trim(),
        issuer: issuerMatch?.[1]?.trim() || 'unknown',
        validFrom,
        validTo,
        daysUntilExpiry,
        isExpired: daysUntilExpiry < 0,
        isExpiringSoon: daysUntilExpiry >= 0 && daysUntilExpiry <= 30,
        san: san.length > 0 ? san : undefined,
      });
    } catch (error) {
      resolve(null);
    }
  });
};