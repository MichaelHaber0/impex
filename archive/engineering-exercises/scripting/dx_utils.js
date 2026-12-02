// Robust Configuration Validator & Diagnostic Utility
export class ConfigValidator {
    constructor(schema) {
        this.schema = schema;
    }

    validate(config) {
        const errors = [];
        for (const [key, rules] of Object.entries(this.schema)) {
            const val = config[key];

            if (rules.required && (val === undefined || val === null || val === '')) {
                errors.push(`Missing required field: '${key}'`);
                continue;
            }

            if (val !== undefined && val !== null) {
                if (rules.type && typeof val !== rules.type) {
                    errors.push(`Field '${key}' expected type '${rules.type}', got '${typeof val}'`);
                }

                if (rules.min !== undefined && val < rules.min) {
                    errors.push(`Field '${key}' must be >= ${rules.min}, got ${val}`);
                }

                if (rules.max !== undefined && val > rules.max) {
                    errors.push(`Field '${key}' must be <= ${rules.max}, got ${val}`);
                }

                if (rules.enum && !rules.enum.includes(val)) {
                    errors.push(`Field '${key}' must be one of [${rules.enum.join(', ')}], got '${val}'`);
                }
            }
        }

        return {
            valid: errors.length === 0,
            errors
        };
    }
}

// Structured Diagnostic Telemetry Logger
export class DiagnosticLogger {
    constructor(componentName) {
        this.componentName = componentName;
        this.logs = [];
    }

    _log(level, message, meta = {}) {
        const entry = {
            timestamp: new Date().toISOString(),
            component: this.componentName,
            level,
            message,
            meta
        };
        this.logs.push(entry);
        return entry;
    }

    info(msg, meta) { return this._log('INFO', msg, meta); }
    warn(msg, meta) { return this._log('WARN', msg, meta); }
    error(msg, meta) { return this._log('ERROR', msg, meta); }

    getLogs() {
        return this.logs;
    }
}
