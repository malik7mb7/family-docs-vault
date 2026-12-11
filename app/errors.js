/** An error the user can act on. `code` selects the message in i18n.js. */
export class VaultError extends Error {
  constructor(code, params = {}) {
    super(code);
    this.name = "VaultError";
    this.code = code;
    this.params = params;
  }
}
