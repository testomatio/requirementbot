import { GenerateFromCode } from './generate-from-code.js';

export class UpdateFromCode extends GenerateFromCode {
  static command = 'update:from-code';
  static description = 'update requirements after code changes since the last baseline commit';
  mode = 'update';
}
