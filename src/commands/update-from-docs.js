import { GenerateFromDocs } from './generate-from-docs.js';

export class UpdateFromDocs extends GenerateFromDocs {
  static command = 'update:from-docs';
  static description = 'update requirements from changed user documentation';
  mode = 'update';
}
