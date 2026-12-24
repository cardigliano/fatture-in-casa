// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Migrazioni dello schema, applicate in ordine e registrate in PRAGMA user_version.
 * Una migrazione rilasciata non si modifica mai: se ne aggiunge una nuova.
 * Lo schema Drizzle in schema.ts deve restare allineato (verificato dai test).
 */
export interface Migration {
  version: number
  name: string
  sql: string
  /** La migrazione ricostruisce tabelle (CREATE nuova, copia, DROP, RENAME): chiavi esterne spente. */
  rebuildsTables?: boolean
}

export const migrations: Migration[] = [
  {
    version: 1,
    name: 'company',
    sql: `
      CREATE TABLE company (
        id            INTEGER PRIMARY KEY CHECK (id = 1),
        name          TEXT    NOT NULL,
        activity_type TEXT    NOT NULL,
        tax_regime    TEXT    NOT NULL,
        created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ) STRICT;
    `,
  },
  {
    version: 2,
    name: 'company_details_and_contacts',
    sql: `
      ALTER TABLE company ADD COLUMN first_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN last_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN country TEXT NOT NULL DEFAULT 'IT';
      ALTER TABLE company ADD COLUMN vat_number TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN tax_code TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN address TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN street_number TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN postal_code TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN city TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN province TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN rea_enabled INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE company ADD COLUMN rea_office TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN rea_number TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN rea_share_capital TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN rea_sole_shareholder TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN rea_liquidation TEXT NOT NULL DEFAULT 'LN';
      ALTER TABLE company ADD COLUMN email TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN pec TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN phone TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN iban TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN payment_beneficiary TEXT NOT NULL DEFAULT '';
      ALTER TABLE company ADD COLUMN welfare_enabled INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE company ADD COLUMN welfare_type TEXT NOT NULL DEFAULT 'TC22';
      ALTER TABLE company ADD COLUMN welfare_rate TEXT NOT NULL DEFAULT '4';
      ALTER TABLE company ADD COLUMN welfare_subject_to_withholding INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE company ADD COLUMN withholding_enabled INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE company ADD COLUMN withholding_rate TEXT NOT NULL DEFAULT '20';
      ALTER TABLE company ADD COLUMN withholding_reason TEXT NOT NULL DEFAULT 'A';
      ALTER TABLE company ADD COLUMN feature_overrides TEXT NOT NULL DEFAULT '{}';

      CREATE TABLE contacts (
        id             INTEGER PRIMARY KEY,
        is_customer    INTEGER NOT NULL,
        is_supplier    INTEGER NOT NULL,
        type           TEXT    NOT NULL,
        name           TEXT    NOT NULL DEFAULT '',
        first_name     TEXT    NOT NULL DEFAULT '',
        last_name      TEXT    NOT NULL DEFAULT '',
        country        TEXT    NOT NULL DEFAULT 'IT',
        vat_number     TEXT    NOT NULL DEFAULT '',
        tax_code       TEXT    NOT NULL DEFAULT '',
        address        TEXT    NOT NULL DEFAULT '',
        street_number  TEXT    NOT NULL DEFAULT '',
        postal_code    TEXT    NOT NULL DEFAULT '',
        city           TEXT    NOT NULL DEFAULT '',
        province       TEXT    NOT NULL DEFAULT '',
        recipient_code TEXT    NOT NULL DEFAULT '',
        pec            TEXT    NOT NULL DEFAULT '',
        email          TEXT    NOT NULL DEFAULT '',
        phone          TEXT    NOT NULL DEFAULT '',
        notes          TEXT    NOT NULL DEFAULT '',
        -- Nome per elenchi e ordinamento: ragione sociale, oppure "Nome Cognome".
        display_name   TEXT    GENERATED ALWAYS AS (CASE WHEN name <> '' THEN name ELSE trim(first_name || ' ' || last_name) END) VIRTUAL,
        created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        -- Eliminazione logica: le anagrafiche usate nei documenti restano leggibili (SPECS §5).
        deleted_at     TEXT,
        CHECK (is_customer IN (0, 1) AND is_supplier IN (0, 1) AND (is_customer = 1 OR is_supplier = 1))
      ) STRICT;
      CREATE INDEX contacts_vat ON contacts (country, vat_number) WHERE vat_number <> '';
      CREATE INDEX contacts_tax_code ON contacts (tax_code) WHERE tax_code <> '';
      CREATE INDEX contacts_display_name ON contacts (display_name COLLATE NOCASE);
    `,
  },
  {
    version: 3,
    name: 'documents',
    sql: `
      -- Numerazione per (tipo, anno): senza buchi, aggiornata solo dentro la transazione di emissione (SPECS §12).
      CREATE TABLE document_sequences (
        kind        TEXT    NOT NULL,
        year        INTEGER NOT NULL,
        last_number INTEGER NOT NULL DEFAULT 0,
        last_date   TEXT,
        PRIMARY KEY (kind, year)
      ) STRICT;

      CREATE TABLE documents (
        id                  INTEGER PRIMARY KEY,
        kind                TEXT    NOT NULL,
        document_type       TEXT,
        status              TEXT    NOT NULL CHECK (status IN ('draft', 'issued')),
        source              TEXT    NOT NULL DEFAULT 'manual',
        year                INTEGER,
        number              INTEGER,
        external_number     TEXT,
        date                TEXT    NOT NULL,
        due_date            TEXT,
        reason              TEXT    NOT NULL DEFAULT '',
        notes               TEXT    NOT NULL DEFAULT '',
        stamp_duty          INTEGER NOT NULL DEFAULT 0,
        contact_id          INTEGER REFERENCES contacts (id),
        related_document_id INTEGER REFERENCES documents (id),
        currency            TEXT    NOT NULL DEFAULT 'EUR',
        exchange_rate       TEXT,
        exchange_rate_date  TEXT,
        exchange_rate_source TEXT,
        welfare_type        TEXT,
        welfare_rate        TEXT,
        welfare_subject_to_withholding INTEGER,
        withholding_rate    TEXT,
        withholding_reason  TEXT,
        -- Importi in centesimi, nella valuta del documento; *_eur sono gli equivalenti in euro.
        taxable             INTEGER NOT NULL DEFAULT 0,
        tax                 INTEGER NOT NULL DEFAULT 0,
        total               INTEGER NOT NULL DEFAULT 0,
        net_amount          INTEGER NOT NULL DEFAULT 0,
        welfare_amount      INTEGER,
        withholding_amount  INTEGER,
        taxable_eur         INTEGER,
        tax_eur             INTEGER,
        total_eur           INTEGER,
        withholding_eur     INTEGER,
        net_eur             INTEGER,
        vat_summary         TEXT    NOT NULL DEFAULT '[]',
        -- Dati di azienda e cliente congelati all'emissione: i documenti emessi si mostrano sempre da qui.
        company_snapshot    TEXT,
        contact_snapshot    TEXT,
        issued_at           TEXT,
        created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        CHECK (status = 'draft' OR (number IS NOT NULL AND year IS NOT NULL))
      ) STRICT;
      CREATE UNIQUE INDEX documents_number ON documents (kind, year, number) WHERE number IS NOT NULL;
      CREATE INDEX documents_kind_date ON documents (kind, date);
      CREATE INDEX documents_contact ON documents (contact_id);
      CREATE INDEX documents_related ON documents (related_document_id);

      CREATE TABLE document_lines (
        id                      INTEGER PRIMARY KEY,
        document_id             INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        position                INTEGER NOT NULL,
        description             TEXT    NOT NULL,
        quantity                TEXT    NOT NULL,
        unit                    TEXT    NOT NULL DEFAULT '',
        unit_price              TEXT    NOT NULL,
        vat_rate                TEXT    NOT NULL,
        vat_nature              TEXT,
        line_total              INTEGER NOT NULL,
        subject_to_withholding  INTEGER NOT NULL,
        subject_to_welfare_fund INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX document_lines_document ON document_lines (document_id, position);

      -- Un documento emesso non si modifica né si elimina (SPECS §7.4). Il core lo rispetta già;
      -- i trigger lo garantiscono anche contro errori futuri.
      CREATE TRIGGER documents_issued_immutable BEFORE UPDATE ON documents
        WHEN OLD.status = 'issued' AND OLD.source = 'manual'
          AND (NEW.number IS NOT OLD.number OR NEW.year IS NOT OLD.year OR NEW.date IS NOT OLD.date
               OR NEW.kind IS NOT OLD.kind OR NEW.status IS NOT OLD.status)
        BEGIN SELECT RAISE(ABORT, 'Documento emesso: non modificabile'); END;
      CREATE TRIGGER documents_issued_undeletable BEFORE DELETE ON documents
        WHEN OLD.status = 'issued' AND OLD.source = 'manual'
        BEGIN SELECT RAISE(ABORT, 'Documento emesso: non eliminabile'); END;
    `,
  },
  {
    version: 4,
    name: 'company_logo',
    sql: `
      -- Logo per PDF ed email, come data URL (PNG, JPEG o SVG). Non entra nei dati congelati dei documenti.
      ALTER TABLE company ADD COLUMN logo TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 5,
    name: 'lookups',
    sql: `
      -- Dati pubblici per le ricerche (SPECS §6): si sostituiscono per intero a ogni aggiornamento.
      -- search: testo normalizzato (minuscolo, senza accenti) su cui si cerca.
      CREATE TABLE municipalities (
        cadastral_code         TEXT PRIMARY KEY,
        istat_code             TEXT NOT NULL,
        name                   TEXT NOT NULL,
        province               TEXT NOT NULL,
        region                 TEXT NOT NULL,
        postal_code            TEXT NOT NULL DEFAULT '',
        multiple_postal_codes  INTEGER NOT NULL DEFAULT 0,
        search                 TEXT NOT NULL
      ) STRICT;
      CREATE INDEX municipalities_search ON municipalities (search);

      CREATE TABLE pa_entities (
        code            TEXT PRIMARY KEY,
        name            TEXT NOT NULL,
        tax_code        TEXT NOT NULL,
        category        TEXT NOT NULL,
        cadastral_code  TEXT NOT NULL,
        postal_code     TEXT NOT NULL,
        address         TEXT NOT NULL,
        pec             TEXT NOT NULL
      ) STRICT;
      CREATE INDEX pa_entities_tax_code ON pa_entities (tax_code);

      CREATE TABLE pa_offices (
        office_code      TEXT PRIMARY KEY,
        entity_code      TEXT NOT NULL,
        entity_name      TEXT NOT NULL,
        office_name      TEXT NOT NULL,
        tax_code         TEXT NOT NULL,
        cadastral_code   TEXT NOT NULL,
        postal_code      TEXT NOT NULL,
        address          TEXT NOT NULL,
        pec              TEXT NOT NULL,
        invoicing_since  TEXT NOT NULL,
        search           TEXT NOT NULL
      ) STRICT;

      -- Stato di ogni insieme di dati: da dove viene, quando è stato aggiornato, ultimo errore.
      CREATE TABLE lookup_datasets (
        name         TEXT PRIMARY KEY,
        origin       TEXT NOT NULL,
        source_date  TEXT NOT NULL,
        updated_at   TEXT NOT NULL,
        rows         INTEGER NOT NULL,
        last_error   TEXT,
        last_attempt TEXT
      ) STRICT;
    `,
  },
  {
    version: 6,
    name: 'imported_documents',
    rebuildsTables: true,
    sql: `
      -- Documenti importati (SPECS §15): un acquisto o una fattura di un altro programma può non avere un nostro
      -- numero. Il vincolo sul numero vale solo per i documenti creati in app. File originale e tipo di ritenuta
      -- letti dall'XML.
      CREATE TABLE documents_new (
        id                  INTEGER PRIMARY KEY,
        kind                TEXT    NOT NULL,
        document_type       TEXT,
        status              TEXT    NOT NULL CHECK (status IN ('draft', 'issued')),
        source              TEXT    NOT NULL DEFAULT 'manual',
        year                INTEGER,
        number              INTEGER,
        external_number     TEXT,
        date                TEXT    NOT NULL,
        due_date            TEXT,
        reason              TEXT    NOT NULL DEFAULT '',
        notes               TEXT    NOT NULL DEFAULT '',
        stamp_duty          INTEGER NOT NULL DEFAULT 0,
        contact_id          INTEGER REFERENCES contacts (id),
        related_document_id INTEGER REFERENCES documents (id),
        currency            TEXT    NOT NULL DEFAULT 'EUR',
        exchange_rate       TEXT,
        exchange_rate_date  TEXT,
        exchange_rate_source TEXT,
        welfare_type        TEXT,
        welfare_rate        TEXT,
        welfare_subject_to_withholding INTEGER,
        withholding_rate    TEXT,
        withholding_reason  TEXT,
        withholding_type    TEXT,
        taxable             INTEGER NOT NULL DEFAULT 0,
        tax                 INTEGER NOT NULL DEFAULT 0,
        total               INTEGER NOT NULL DEFAULT 0,
        net_amount          INTEGER NOT NULL DEFAULT 0,
        welfare_amount      INTEGER,
        withholding_amount  INTEGER,
        taxable_eur         INTEGER,
        tax_eur             INTEGER,
        total_eur           INTEGER,
        withholding_eur     INTEGER,
        net_eur             INTEGER,
        vat_summary         TEXT    NOT NULL DEFAULT '[]',
        company_snapshot    TEXT,
        contact_snapshot    TEXT,
        -- File così come è arrivato (XML o p7m), in files/originals/, e il suo nome originale.
        original_file       TEXT,
        original_file_name  TEXT,
        issued_at           TEXT,
        created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        CHECK (status = 'draft' OR source <> 'manual' OR (number IS NOT NULL AND year IS NOT NULL))
      ) STRICT;
      INSERT INTO documents_new (
        id, kind, document_type, status, source, year, number, external_number, date, due_date, reason, notes,
        stamp_duty, contact_id, related_document_id, currency, exchange_rate, exchange_rate_date,
        exchange_rate_source, welfare_type, welfare_rate, welfare_subject_to_withholding, withholding_rate,
        withholding_reason, taxable, tax, total, net_amount, welfare_amount, withholding_amount, taxable_eur,
        tax_eur, total_eur, withholding_eur, net_eur, vat_summary, company_snapshot, contact_snapshot, issued_at,
        created_at, updated_at)
      SELECT
        id, kind, document_type, status, source, year, number, external_number, date, due_date, reason, notes,
        stamp_duty, contact_id, related_document_id, currency, exchange_rate, exchange_rate_date,
        exchange_rate_source, welfare_type, welfare_rate, welfare_subject_to_withholding, withholding_rate,
        withholding_reason, taxable, tax, total, net_amount, welfare_amount, withholding_amount, taxable_eur,
        tax_eur, total_eur, withholding_eur, net_eur, vat_summary, company_snapshot, contact_snapshot, issued_at,
        created_at, updated_at
      FROM documents;
      DROP TABLE documents;
      ALTER TABLE documents_new RENAME TO documents;

      CREATE UNIQUE INDEX documents_number ON documents (kind, year, number) WHERE number IS NOT NULL;
      CREATE INDEX documents_kind_date ON documents (kind, date);
      CREATE INDEX documents_contact ON documents (contact_id);
      CREATE INDEX documents_related ON documents (related_document_id);
      CREATE INDEX documents_original_file ON documents (original_file);

      CREATE TRIGGER documents_issued_immutable BEFORE UPDATE ON documents
        WHEN OLD.status = 'issued' AND OLD.source = 'manual'
          AND (NEW.number IS NOT OLD.number OR NEW.year IS NOT OLD.year OR NEW.date IS NOT OLD.date
               OR NEW.kind IS NOT OLD.kind OR NEW.status IS NOT OLD.status)
        BEGIN SELECT RAISE(ABORT, 'Documento emesso: non modificabile'); END;
      CREATE TRIGGER documents_issued_undeletable BEFORE DELETE ON documents
        WHEN OLD.status = 'issued' AND OLD.source = 'manual'
        BEGIN SELECT RAISE(ABORT, 'Documento emesso: non eliminabile'); END;
    `,
  },
  {
    version: 7,
    name: 'sdi',
    sql: `
      -- Canale di invio allo SdI (SPECS §13): PEC dell'azienda o caricamento a mano sul portale.
      ALTER TABLE company ADD COLUMN sdi_channel TEXT NOT NULL DEFAULT 'pec';

      -- Casella PEC dell'azienda (al massimo una). La password sta nel database cifrato.
      CREATE TABLE pec_accounts (
        id              INTEGER PRIMARY KEY CHECK (id = 1),
        address         TEXT    NOT NULL,
        username        TEXT    NOT NULL,
        password        TEXT    NOT NULL,
        smtp_host       TEXT    NOT NULL,
        smtp_port       INTEGER NOT NULL,
        smtp_security   TEXT    NOT NULL CHECK (smtp_security IN ('ssl', 'starttls')),
        imap_host       TEXT    NOT NULL,
        imap_port       INTEGER NOT NULL,
        imap_security   TEXT    NOT NULL CHECK (imap_security IN ('ssl', 'starttls')),
        imap_folder     TEXT    NOT NULL DEFAULT 'INBOX',
        verified_at     TEXT,
        -- Indirizzo sdiNN@pec.fatturapa.it indicato dallo SdI nelle risposte.
        sdi_address     TEXT,
        -- Lettura: solo i messaggi nuovi (UID dopo last_uid, con lo stesso UIDVALIDITY), mai la storia prima di since.
        uid_validity    INTEGER,
        last_uid        INTEGER,
        since           TEXT,
        last_poll_at    TEXT,
        last_error      TEXT,
        last_error_at   TEXT,
        updated_at      TEXT    NOT NULL
      ) STRICT;

      -- Invii allo SdI: uno per tentativo, con l'XML esatto inviato. Il documento riporta lo stato dell'ultimo.
      CREATE TABLE sdi_submissions (
        id              INTEGER PRIMARY KEY,
        document_id     INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        provider        TEXT    NOT NULL CHECK (provider IN ('pec', 'manual')),
        status          TEXT    NOT NULL,
        progressive     TEXT    NOT NULL UNIQUE,
        file_name       TEXT    NOT NULL UNIQUE,
        xml             TEXT    NOT NULL,
        sdi_id          TEXT,
        message         TEXT,
        -- Errori della notifica di scarto: [{ code, description, hint }].
        errors          TEXT    NOT NULL DEFAULT '[]',
        pec_message_id  TEXT,
        -- Esito registrato a mano (canale manuale), correggibile.
        manual_outcome  INTEGER NOT NULL DEFAULT 0,
        created_at      TEXT    NOT NULL,
        status_at       TEXT    NOT NULL
      ) STRICT;
      CREATE INDEX sdi_submissions_document ON sdi_submissions (document_id, id);
      CREATE INDEX sdi_submissions_pec_message ON sdi_submissions (pec_message_id);

      -- Ricevute e notifiche dello SdI collegate a un invio (RC, NS, MC, NE, DT, AT), così come arrivate.
      CREATE TABLE sdi_receipts (
        id              INTEGER PRIMARY KEY,
        submission_id   INTEGER NOT NULL REFERENCES sdi_submissions (id) ON DELETE CASCADE,
        type            TEXT    NOT NULL,
        file_name       TEXT    NOT NULL,
        content         BLOB    NOT NULL,
        received_at     TEXT    NOT NULL,
        UNIQUE (submission_id, file_name)
      ) STRICT;

      -- Fatture ricevute dallo SdI via PEC (SPECS §14): un file per riga, idempotente.
      CREATE TABLE sdi_receptions (
        id              INTEGER PRIMARY KEY,
        message_key     TEXT    NOT NULL,
        file_name       TEXT    NOT NULL,
        status          TEXT    NOT NULL CHECK (status IN ('pending', 'imported', 'duplicate', 'error')),
        message         TEXT,
        document_id     INTEGER REFERENCES documents (id) ON DELETE SET NULL,
        attempts        INTEGER NOT NULL DEFAULT 0,
        content         BLOB,
        created_at      TEXT    NOT NULL,
        updated_at      TEXT    NOT NULL,
        UNIQUE (message_key, file_name)
      ) STRICT;

      ALTER TABLE documents ADD COLUMN sdi_status TEXT;

      -- Contatori dell'app (progressivo d'invio SdI).
      CREATE TABLE counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT;
    `,
  },
  {
    version: 8,
    name: 'manual_purchases_and_self_invoices',
    rebuildsTables: true,
    sql: `
      -- Acquisti registrati a mano (SPECS §17): emessi subito, senza numero, modificabili ed eliminabili.
      -- Autofattura non necessaria per un acquisto (per esempio gestita dal commercialista).
      CREATE TABLE documents_new (
        id                  INTEGER PRIMARY KEY,
        kind                TEXT    NOT NULL,
        document_type       TEXT,
        status              TEXT    NOT NULL CHECK (status IN ('draft', 'issued')),
        source              TEXT    NOT NULL DEFAULT 'manual',
        year                INTEGER,
        number              INTEGER,
        external_number     TEXT,
        date                TEXT    NOT NULL,
        due_date            TEXT,
        reason              TEXT    NOT NULL DEFAULT '',
        notes               TEXT    NOT NULL DEFAULT '',
        stamp_duty          INTEGER NOT NULL DEFAULT 0,
        contact_id          INTEGER REFERENCES contacts (id),
        related_document_id INTEGER REFERENCES documents (id),
        currency            TEXT    NOT NULL DEFAULT 'EUR',
        exchange_rate       TEXT,
        exchange_rate_date  TEXT,
        exchange_rate_source TEXT,
        welfare_type        TEXT,
        welfare_rate        TEXT,
        welfare_subject_to_withholding INTEGER,
        withholding_rate    TEXT,
        withholding_reason  TEXT,
        withholding_type    TEXT,
        taxable             INTEGER NOT NULL DEFAULT 0,
        tax                 INTEGER NOT NULL DEFAULT 0,
        total               INTEGER NOT NULL DEFAULT 0,
        net_amount          INTEGER NOT NULL DEFAULT 0,
        welfare_amount      INTEGER,
        withholding_amount  INTEGER,
        taxable_eur         INTEGER,
        tax_eur             INTEGER,
        total_eur           INTEGER,
        withholding_eur     INTEGER,
        net_eur             INTEGER,
        vat_summary         TEXT    NOT NULL DEFAULT '[]',
        company_snapshot    TEXT,
        contact_snapshot    TEXT,
        original_file       TEXT,
        original_file_name  TEXT,
        sdi_status          TEXT,
        self_invoice_not_needed_at TEXT,
        issued_at           TEXT,
        created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        CHECK (status = 'draft' OR source <> 'manual' OR kind = 'purchase'
               OR (number IS NOT NULL AND year IS NOT NULL))
      ) STRICT;
      INSERT INTO documents_new (id, kind, document_type, status, source, year, number, external_number, date, due_date, reason, notes,
        stamp_duty, contact_id, related_document_id, currency, exchange_rate, exchange_rate_date,
        exchange_rate_source, welfare_type, welfare_rate, welfare_subject_to_withholding, withholding_rate,
        withholding_reason, withholding_type, taxable, tax, total, net_amount, welfare_amount, withholding_amount,
        taxable_eur, tax_eur, total_eur, withholding_eur, net_eur, vat_summary, company_snapshot, contact_snapshot,
        original_file, original_file_name, sdi_status, issued_at, created_at, updated_at)
      SELECT id, kind, document_type, status, source, year, number, external_number, date, due_date, reason, notes,
        stamp_duty, contact_id, related_document_id, currency, exchange_rate, exchange_rate_date,
        exchange_rate_source, welfare_type, welfare_rate, welfare_subject_to_withholding, withholding_rate,
        withholding_reason, withholding_type, taxable, tax, total, net_amount, welfare_amount, withholding_amount,
        taxable_eur, tax_eur, total_eur, withholding_eur, net_eur, vat_summary, company_snapshot, contact_snapshot,
        original_file, original_file_name, sdi_status, issued_at, created_at, updated_at
      FROM documents;
      DROP TABLE documents;
      ALTER TABLE documents_new RENAME TO documents;

      CREATE UNIQUE INDEX documents_number ON documents (kind, year, number) WHERE number IS NOT NULL;
      CREATE INDEX documents_kind_date ON documents (kind, date);
      CREATE INDEX documents_contact ON documents (contact_id);
      CREATE INDEX documents_related ON documents (related_document_id);
      CREATE INDEX documents_original_file ON documents (original_file);

      CREATE TRIGGER documents_issued_immutable BEFORE UPDATE ON documents
        WHEN OLD.status = 'issued' AND OLD.source = 'manual' AND OLD.kind <> 'purchase'
          AND (NEW.number IS NOT OLD.number OR NEW.year IS NOT OLD.year OR NEW.date IS NOT OLD.date
               OR NEW.kind IS NOT OLD.kind OR NEW.status IS NOT OLD.status)
        BEGIN SELECT RAISE(ABORT, 'Documento emesso: non modificabile'); END;
      CREATE TRIGGER documents_issued_undeletable BEFORE DELETE ON documents
        WHEN OLD.status = 'issued' AND OLD.source = 'manual' AND OLD.kind <> 'purchase'
        BEGIN SELECT RAISE(ABORT, 'Documento emesso: non eliminabile'); END;
    `,
  },
  {
    version: 9,
    name: 'payments',
    sql: `
      -- Incassi delle fatture (SPECS §19): importi in centesimi nella valuta della fattura.
      CREATE TABLE document_payments (
        id           INTEGER PRIMARY KEY,
        document_id  INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        amount       INTEGER NOT NULL CHECK (amount > 0),
        date         TEXT    NOT NULL,
        method       TEXT    NOT NULL,
        notes        TEXT    NOT NULL DEFAULT '',
        created_at   TEXT    NOT NULL
      ) STRICT;
      CREATE INDEX document_payments_document ON document_payments (document_id);
      CREATE INDEX document_payments_date ON document_payments (date);
    `,
  },
  {
    version: 10,
    name: 'sistema_ts',
    sql: `
      -- Fattura sanitaria cartacea e dati per il Sistema TS (SPECS §18): modificabili anche dopo l'emissione,
      -- quindi fuori dai controlli del trigger sugli emessi.
      ALTER TABLE documents ADD COLUMN health_expense INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE documents ADD COLUMN ts_expense_type TEXT;
      ALTER TABLE documents ADD COLUMN ts_traceable INTEGER;
      ALTER TABLE documents ADD COLUMN ts_opposition INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE documents ADD COLUMN ts_payment_date TEXT;
      ALTER TABLE documents ADD COLUMN ts_data_updated_at TEXT;
      ALTER TABLE documents ADD COLUMN ts_status TEXT;

      -- Credenziali e collegamento (una sola riga). Il database è cifrato: password e pincode restano qui.
      CREATE TABLE ts_account (
        id               INTEGER PRIMARY KEY CHECK (id = 1),
        username         TEXT    NOT NULL DEFAULT '',
        password         TEXT    NOT NULL DEFAULT '',
        pincode          TEXT    NOT NULL DEFAULT '',
        environment      TEXT    NOT NULL DEFAULT 'production' CHECK (environment IN ('production', 'test')),
        endpoint         TEXT,
        certificate      TEXT,
        updated_at       TEXT    NOT NULL
      ) STRICT;

      -- Storico: una riga per tentativo (SPECS §18).
      CREATE TABLE ts_submissions (
        id               INTEGER PRIMARY KEY,
        document_id      INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        operation        TEXT    NOT NULL CHECK (operation IN ('insert', 'update', 'refund', 'cancel')),
        status           TEXT    NOT NULL
                         CHECK (status IN ('queued', 'accepted', 'accepted_with_warnings', 'rejected', 'failed')),
        environment      TEXT    NOT NULL,
        attempt          INTEGER NOT NULL DEFAULT 1,
        protocol         TEXT,
        messages         TEXT    NOT NULL DEFAULT '[]',
        error            TEXT,
        next_attempt_at  TEXT,
        created_at       TEXT    NOT NULL,
        completed_at     TEXT
      ) STRICT;
      CREATE INDEX ts_submissions_document ON ts_submissions (document_id, id);
      CREATE INDEX ts_submissions_queued ON ts_submissions (status) WHERE status = 'queued';
    `,
  },
  {
    version: 11,
    name: 'email_backup_system',
    sql: `
      -- Registro attività (SPECS §23, senza colonna utente): azioni amministrative e fiscali.
      -- Nessuna chiave esterna: la voce resta anche se il documento viene eliminato.
      CREATE TABLE activity_log (
        id           INTEGER PRIMARY KEY,
        at           TEXT    NOT NULL,
        action       TEXT    NOT NULL,
        subject      TEXT    NOT NULL DEFAULT '',
        details      TEXT    NOT NULL DEFAULT '',
        document_id  INTEGER
      ) STRICT;
      CREATE INDEX activity_log_at ON activity_log (at);

      -- Lavori pianificati (SPECS §24): ultimo giro, esito, prossimo giro.
      CREATE TABLE scheduled_runs (
        name         TEXT    PRIMARY KEY,
        last_run_at  TEXT,
        last_ok_at   TEXT,
        last_error   TEXT,
        next_run_at  TEXT
      ) STRICT;

      -- Backup. La chiave di recupero apre i file di backup anche su un altro computer.
      CREATE TABLE backup_settings (
        id                         INTEGER PRIMARY KEY CHECK (id = 1),
        enabled                    INTEGER NOT NULL DEFAULT 1,
        folder                     TEXT,
        keep_daily                 INTEGER NOT NULL DEFAULT 30,
        keep_monthly               INTEGER NOT NULL DEFAULT 12,
        recovery_key               TEXT    NOT NULL,
        recovery_key_confirmed_at  TEXT,
        last_backup_at             TEXT,
        last_backup_file           TEXT,
        last_backup_size           INTEGER,
        last_error                 TEXT,
        last_error_at              TEXT,
        updated_at                 TEXT    NOT NULL
      ) STRICT;

      -- Account SMTP dell'azienda per le email ai clienti (SPECS §20).
      CREATE TABLE email_account (
        id             INTEGER PRIMARY KEY CHECK (id = 1),
        address        TEXT    NOT NULL,
        username       TEXT    NOT NULL,
        password       TEXT    NOT NULL,
        smtp_host      TEXT    NOT NULL,
        smtp_port      INTEGER NOT NULL,
        smtp_security  TEXT    NOT NULL CHECK (smtp_security IN ('ssl', 'starttls')),
        verified_at    TEXT,
        last_error     TEXT,
        last_error_at  TEXT,
        updated_at     TEXT    NOT NULL
      ) STRICT;

      -- Email dei documenti: una riga per invio, con i tentativi (al massimo 3).
      CREATE TABLE document_emails (
        id               INTEGER PRIMARY KEY,
        document_id      INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        recipient        TEXT    NOT NULL,
        cc               TEXT    NOT NULL DEFAULT '',
        subject          TEXT    NOT NULL,
        message          TEXT    NOT NULL DEFAULT '',
        status           TEXT    NOT NULL CHECK (status IN ('queued', 'sent', 'failed')),
        attempts         INTEGER NOT NULL DEFAULT 0,
        error            TEXT,
        next_attempt_at  TEXT,
        message_id       TEXT,
        created_at       TEXT    NOT NULL,
        sent_at          TEXT
      ) STRICT;
      CREATE INDEX document_emails_document ON document_emails (document_id, id);
      CREATE INDEX document_emails_queued ON document_emails (status) WHERE status = 'queued';

      -- Conservazione a norma (SPECS §22): servizio gratuito dell'Agenzia delle Entrate o altro.
      ALTER TABLE company ADD COLUMN legal_storage_method TEXT;
      ALTER TABLE company ADD COLUMN legal_storage_confirmed_at TEXT;
    `,
  },
  {
    version: 12,
    name: 'pdf_credit',
    sql: `
      -- "Generato con Fatture in Casa" nel piè di pagina dei PDF; si toglie da Dati azienda.
      ALTER TABLE company ADD COLUMN pdf_credit INTEGER NOT NULL DEFAULT 1;
    `,
  },
  {
    version: 13,
    name: 'number_format',
    sql: `
      -- Formato del numero: "1/2026" (number_year) o "2026-001" (year_number). Quello dell'azienda vale per le
      -- prossime emissioni; ogni documento conserva il suo, così il numero mostrato resta quello dell'XML.
      ALTER TABLE company ADD COLUMN number_format TEXT NOT NULL DEFAULT 'number_year'
        CHECK (number_format IN ('number_year', 'year_number'));
      ALTER TABLE documents ADD COLUMN number_format TEXT NOT NULL DEFAULT 'number_year'
        CHECK (number_format IN ('number_year', 'year_number'));
    `,
  },
  {
    version: 14,
    name: 'pos',
    sql: `
      -- Pagamenti con il POS (SPECS §19): credenziali del fornitore, lettore abbinato e tentativi.
      CREATE TABLE pos_account (
        id             INTEGER PRIMARY KEY CHECK (id = 1),
        api_key        TEXT    NOT NULL,
        merchant_code  TEXT    NOT NULL,
        affiliate_key  TEXT    NOT NULL,
        app_id         TEXT    NOT NULL,
        reader_id      TEXT,
        reader_name    TEXT,
        reader_model   TEXT,
        reader_status  TEXT,
        reader_virtual INTEGER NOT NULL DEFAULT 0,
        verified_at    TEXT,
        updated_at     TEXT    NOT NULL
      ) STRICT;
      CREATE TABLE pos_attempts (
        id               INTEGER PRIMARY KEY,
        document_id      INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        reference        TEXT    NOT NULL UNIQUE,
        reader_id        TEXT    NOT NULL,
        amount           INTEGER NOT NULL CHECK (amount > 0),
        status           TEXT    NOT NULL CHECK (status IN ('starting', 'pending', 'cancelling', 'successful',
                                                          'failed', 'cancelled', 'to_reconcile', 'resolved')),
        checkout_id      TEXT,
        cancel_requested INTEGER NOT NULL DEFAULT 0,
        transaction_id   TEXT UNIQUE,
        transaction_code TEXT,
        paid_at          TEXT,
        reason           TEXT,
        error            TEXT,
        payment_id       INTEGER REFERENCES document_payments (id) ON DELETE SET NULL,
        created_at       TEXT    NOT NULL,
        updated_at       TEXT    NOT NULL,
        finished_at      TEXT
      ) STRICT;
      CREATE INDEX pos_attempts_document ON pos_attempts (document_id);
      CREATE INDEX pos_attempts_payment ON pos_attempts (payment_id);
      -- Un solo pagamento aperto per volta.
      CREATE UNIQUE INDEX pos_attempts_one_open ON pos_attempts ((1))
        WHERE status IN ('starting', 'pending', 'cancelling');
    `,
  },
  {
    version: 15,
    name: 'pos_ecr17',
    sql: `
      -- POS sulla rete locale (Protocollo 17), in alternativa a SumUp.
      ALTER TABLE pos_account ADD COLUMN kind TEXT NOT NULL DEFAULT 'sumup' CHECK (kind IN ('sumup', 'ecr17'));
      ALTER TABLE pos_account ADD COLUMN host TEXT;
      ALTER TABLE pos_account ADD COLUMN port INTEGER;
      ALTER TABLE pos_account ADD COLUMN terminal_id TEXT;
      ALTER TABLE pos_account ADD COLUMN lrc TEXT;
      ALTER TABLE pos_attempts ADD COLUMN kind TEXT NOT NULL DEFAULT 'sumup' CHECK (kind IN ('sumup', 'ecr17'));
      -- Impronta dell'ultimo esito del POS prima del tentativo, ed esito riletto da confermare (JSON).
      ALTER TABLE pos_attempts ADD COLUMN baseline TEXT;
      ALTER TABLE pos_attempts ADD COLUMN found TEXT;
    `,
  },
  {
    version: 16,
    name: 'products',
    sql: `
      -- Prodotti/Servizi da inserire nelle righe dei documenti. Le righe ne copiano i dati, senza riferimento.
      CREATE TABLE products (
        id           INTEGER PRIMARY KEY,
        name         TEXT    NOT NULL CHECK (name <> ''),
        description  TEXT    NOT NULL DEFAULT '',
        unit_price   TEXT    NOT NULL,
        created_at   TEXT    NOT NULL,
        updated_at   TEXT    NOT NULL
      ) STRICT;
      CREATE INDEX products_name ON products (name COLLATE NOCASE);
    `,
  },
]

export const LATEST_SCHEMA_VERSION = migrations.at(-1)?.version ?? 0
