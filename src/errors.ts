export class AuditError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 2) {
    super(message);
    this.name = "AuditError";
    this.exitCode = exitCode;
  }
}

export class SsrfError extends AuditError {
  constructor(message: string) {
    super(message, 2);
    this.name = "SsrfError";
  }
}

export class NetworkError extends AuditError {
  constructor(message: string) {
    super(message, 2);
    this.name = "NetworkError";
  }
}
