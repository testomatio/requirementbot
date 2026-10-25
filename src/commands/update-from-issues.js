import { GenerateFromIssues } from './generate-from-issues.js';

export class UpdateFromIssues extends GenerateFromIssues {
  static command = 'update:from-issues';
  static description = 'update requirements with issues changed since the last fetch';
  mode = 'update';
}
