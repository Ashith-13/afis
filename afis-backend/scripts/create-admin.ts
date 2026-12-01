import mongoose from 'mongoose';
import readline from 'readline';
import env from '../src/config/env';
import { User, UserRole } from '../src/models/User';
import logger from '../src/utils/logger';

async function prompt(question: string, hidden: boolean = false): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    if (hidden && process.stdin.isTTY) {
      process.stdout.write(question);
      let input = '';
      process.stdin.setRawMode?.(true);
      process.stdin.resume();
      process.stdin.setEncoding('utf8');

      const onData = (char: string) => {
        if (char === '\n' || char === '\r' || char === '\u0004') {
          process.stdin.setRawMode?.(false);
          process.stdin.pause();
          process.stdin.removeListener('data', onData);
          process.stdout.write('\n');
          rl.close();
          resolve(input.trim());
        } else if (char === '\u0003') {
          // Ctrl+C
          process.exit(1);
        } else if (char === '\b' || char === '\x7f') {
          if (input.length > 0) {
            input = input.slice(0, -1);
            process.stdout.write('\b \b');
          }
        } else {
          input += char;
          process.stdout.write('*');
        }
      };

      process.stdin.on('data', onData);
    } else {
      rl.question(question, (answer) => {
        rl.close();
        resolve(answer.trim());
      });
    }
  });
}

function parseArgs(): { email?: string; password?: string; name?: string; role?: string; company?: string; help?: string } {
  const args = process.argv.slice(2);
  const result: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      const key = args[i].slice(2);
      const val = args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : 'true';
      result[key] = val;
      if (val !== 'true') i++;
    }
  }
  return result;
}

async function main() {
  const args = parseArgs();

  if (args.help || process.argv.includes('-h') || process.argv.includes('--help')) {
    console.log(`
AFIS User Provisioning CLI
==========================
Usage:
  npm run create-user -- [options]
  or
  npm run create-admin -- [options]

Options:
  --name       User full name (e.g. "Industrial Client")
  --email      Login email address (e.g. "ashith@gmail.com")
  --role       Portal role: "industry", "operator", or "admin" (default: "industry")
  --company    Company name (for industry role, e.g. "JSW Steel")
  --password   Login password (minimum 6 characters)
  --help       Show this help message
`);
    process.exit(0);
  }

  const name = args.name || process.env.ADMIN_NAME || (await prompt('Full Name: '));
  const email = (args.email || process.env.ADMIN_EMAIL || (await prompt('Email address: '))).toLowerCase();
  const roleInput = (args.role || process.env.ADMIN_ROLE || (await prompt('Role [industry/operator/admin] (default: industry): '))) || 'industry';
  const role = roleInput.toLowerCase() as UserRole;

  if (role !== 'admin' && role !== 'operator' && role !== 'industry') {
    console.error('Error: Role must be "industry", "operator", or "admin".');
    process.exit(1);
  }

  const password = args.password || process.env.ADMIN_PASSWORD || (await prompt('Password (min 6 characters): ', true));

  if (!name || name.length < 2) {
    console.error('Error: Name must be at least 2 characters.');
    process.exit(1);
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('Error: Invalid email address format.');
    process.exit(1);
  }

  if (!password || password.length < 6) {
    console.error('Error: Password must be at least 6 characters long.');
    process.exit(1);
  }

  console.log(`Connecting to database...`);
  await mongoose.connect(env.MONGODB_URI);

  try {
    let user = await User.findOne({ email });
    if (user) {
      console.log(`Existing user found for ${email}. Updating role and password...`);
      user.name = name;
      user.role = role;
      if (args.company) {
        user.company = args.company;
      }
      user.password = password; // Pre-save hook will hash with bcrypt cost 12
      user.isActive = true;
      user.isEmailVerified = true;
      user.emailVerifiedAt = new Date();
      user.failedLogins = 0;
      user.lockedUntil = undefined;
      await user.save();
      console.log(`Successfully updated ${role} user: ${email}`);
    } else {
      const defaultCompany = `${name} Logistics`;
      user = new User({
        name,
        email,
        password, // Pre-save hook will hash with bcrypt cost 12
        role,
        company: args.company || (role === 'industry' ? defaultCompany : undefined),
        isActive: true,
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        failedLogins: 0,
      });
      await user.save();
      console.log(`Successfully created new ${role} user: ${email}`);
    }
    console.log(`\nYou can now log in at http://localhost:8080/login`);
    console.log(`Selected Portal Role: ${role === 'operator' || role === 'admin' ? 'Railway Operator' : 'Industry User'}`);
    console.log(`Email: ${email}`);
    if (user.company) console.log(`Company: ${user.company}`);
  } catch (err: any) {
    if (err?.code === 11000 && err?.keyPattern?.normalizedCompanyName) {
      console.error(`\n❌ Company Name Conflict: "${args.company || 'This company'}" is already registered in the AFIS network.`);
      console.error(`In AFIS, each industrial enterprise must have a unique company name.`);
      console.error(`\n💡 Solution: Re-run with a unique company name, for example:`);
      console.error(`   npm run create-user -- --name "${name}" --email "${email}" --role industry --company "${name} Steel" --password "${password}"`);
    } else {
      console.error(`Failed to create/update user: ${err.message}`);
    }
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
