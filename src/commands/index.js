import { Check } from './check.js';
import { Compose } from './compose.js';
import { Connect } from './connect.js';
import { Disconnect } from './disconnect.js';
import { GenerateFromCode } from './generate-from-code.js';
import { GenerateFromDocs } from './generate-from-docs.js';
import { GenerateFromIssues } from './generate-from-issues.js';
import { Login } from './login.js';
import { Logout } from './logout.js';
import { Models } from './models.js';
import { Pull } from './pull.js';
import { Push } from './push.js';
import { Query } from './query.js';
import { Report } from './report.js';
import { Skills } from './skills.js';
import { ListSources } from './sources.js';
import { UpdateFromCode } from './update-from-code.js';
import { UpdateFromDocs } from './update-from-docs.js';
import { UpdateFromIssues } from './update-from-issues.js';

/** Commands in help order. */
export const commands = [
  GenerateFromCode,
  UpdateFromCode,
  GenerateFromIssues,
  UpdateFromIssues,
  GenerateFromDocs,
  UpdateFromDocs,
  Compose,
  Check,
  Report,
  Query,
  Connect,
  Disconnect,
  ListSources,
  Push,
  Pull,
  Skills,
  Models,
  Login,
  Logout,
];
