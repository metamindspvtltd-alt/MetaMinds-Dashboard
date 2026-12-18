const MAX_AGREEMENT_PDF_BYTES = 2 * 1024 * 1024;
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
const AGREEMENT_WINDOW_MS = 48 * 60 * 60 * 1000;
const AGREEMENT_TERM_MONTHS = 9;

function safeFileName(value, field, fail) {
  if (typeof value !== "string") fail(400, `${field} must have a file name.`);
  const fileName = value.replace(/[\\/]/g, "_").replace(/[\u0000-\u001f]/g, "").trim();
  if (!fileName || fileName.length > 180 || !fileName.toLowerCase().endsWith(".pdf")) {
    fail(400, `${field} must be a PDF file with a valid file name.`);
  }
  return fileName;
}

function agreementExpiryDate(dateOfJoining) {
  if (typeof dateOfJoining !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfJoining)) return null;
  const [year, month, day] = dateOfJoining.split("-").map(Number);
  const joiningDate = new Date(Date.UTC(year, month - 1, day));
  if (
    joiningDate.getUTCFullYear() !== year ||
    joiningDate.getUTCMonth() !== month - 1 ||
    joiningDate.getUTCDate() !== day
  ) return null;
  const expiryMonth = new Date(Date.UTC(year, month - 1 + AGREEMENT_TERM_MONTHS, 1));
  const lastDayOfMonth = new Date(Date.UTC(expiryMonth.getUTCFullYear(), expiryMonth.getUTCMonth() + 1, 0)).getUTCDate();
  expiryMonth.setUTCDate(Math.min(day, lastDayOfMonth));
  return expiryMonth.toISOString().slice(0, 10);
}

function agreementTenureExpired(row, now) {
  const expiresAt = agreementExpiryDate(row.dateOfJoining);
  return row.status === "done" && row.reviewStatus === "approved" &&
    Boolean(expiresAt) && now.slice(0, 10) >= expiresAt;
}

function agreementStatus(row, now) {
  if (row.status === "done" && row.reviewStatus === "submitted") return "submitted";
  return agreementTenureExpired(row, now) ? "expired" : row.status;
}

function mapAgreement(row, now) {
  return {
    id: row.id,
    employeeId: row.employeeId,
    employeeName: row.employeeName,
    employeeCode: row.employeeCode,
    photoUrl: row.photoUrl,
    email: row.email,
    employmentType: row.employmentType,
    position: row.position,
    department: row.department,
    status: agreementStatus(row, now),
    tenureExpired: agreementTenureExpired(row, now),
    reviewStatus: row.reviewStatus,
    sentAt: row.sentAt,
    deadlineStartedAt: row.deadlineStartedAt,
    dueAt: row.dueAt,
    completedAt: row.completedAt,
    submittedAt: row.submittedAt,
    approvedAt: row.approvedAt,
    templateName: row.templateName,
    templateVersion: row.templateVersion,
    expiresAt: agreementExpiryDate(row.dateOfJoining),
  };
}

function expireAgreements(db, now) {
  db.prepare(`
    UPDATE employee_agreements
    SET status = 'expired'
    WHERE status = 'pending' AND due_at <= ?
  `).run(now);
}

function getAgreement(db, agreementId, employeeId, fail) {
  const row = db.prepare(`
    SELECT a.id, a.employee_id AS employeeId, a.status, a.sent_at AS sentAt,
           a.deadline_started_at AS deadlineStartedAt, a.due_at AS dueAt,
           a.completed_at AS completedAt, a.response_enc AS responseEnc,
           a.review_status AS reviewStatus, a.submitted_at AS submittedAt,
           a.approval_enc AS approvalEnc, a.approved_at AS approvedAt,
           t.employment_type AS employmentType, t.version AS templateVersion,
           t.original_name AS templateName, t.mime_type AS templateMimeType,
           t.encrypted_content AS templateContent,
           e.full_name AS employeeName, e.employee_id AS employeeCode,
           e.position, e.proposed_joining_date AS dateOfJoining, d.name AS department,
           u.id AS userId, u.email, COALESCE(p.address, '') AS address
    FROM employee_agreements a
    JOIN company_agreement_templates t ON t.id = a.template_id
    JOIN employees e ON e.id = a.employee_id
    JOIN users u ON u.id = e.user_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN employee_self_profiles p ON p.employee_id = e.id
    WHERE a.id = ? AND a.employee_id = ?
  `).get(agreementId, employeeId);
  if (!row) fail(404, "Company agreement not found.");
  return row;
}

function buildAgreementDetail(row, decryptPayload, now) {
  return {
    id: row.id,
    status: agreementTenureExpired(row, now) ? "expired" : row.status,
    sentAt: row.sentAt,
    deadlineStartedAt: row.deadlineStartedAt,
    dueAt: row.dueAt,
    expiresAt: agreementExpiryDate(row.dateOfJoining),
    completedAt: row.completedAt,
    reviewStatus: row.reviewStatus,
    submittedAt: row.submittedAt,
    approvedAt: row.approvedAt,
    employmentType: row.employmentType,
    templateVersion: row.templateVersion,
    employee: {
      fullName: row.employeeName,
      employeeId: row.employeeCode,
      email: row.email,
      address: row.address,
      position: row.position,
      department: row.department ?? "",
      dateOfJoining: row.dateOfJoining,
    },
    template: {
      originalName: row.templateName,
      mimeType: row.templateMimeType,
      dataUrl: decryptPayload(row.templateContent).dataUrl,
    },
    response: row.responseEnc ? decryptPayload(row.responseEnc) : null,
    approval: row.approvalEnc ? decryptPayload(row.approvalEnc) : null,
  };
}

function getEmployeeAgreementRows(db, employeeId, now) {
  return db.prepare(`
    SELECT a.id, a.status, a.sent_at AS sentAt, a.deadline_started_at AS deadlineStartedAt,
           a.due_at AS dueAt, a.completed_at AS completedAt,
           a.review_status AS reviewStatus, a.submitted_at AS submittedAt,
           a.approved_at AS approvedAt,
           t.employment_type AS employmentType, t.version AS templateVersion,
           t.original_name AS templateName, e.proposed_joining_date AS dateOfJoining
    FROM employee_agreements a
    JOIN company_agreement_templates t ON t.id = a.template_id
    JOIN employees e ON e.id = a.employee_id
    WHERE a.employee_id = ?
    ORDER BY a.id DESC
  `).all(employeeId).map((row) => {
    const { dateOfJoining, ...agreement } = row;
    return {
      ...agreement,
      status: agreementTenureExpired(row, now) ? "expired" : row.status,
      expiresAt: agreementExpiryDate(dateOfJoining),
    };
  });
}

function hasCurrentAgreement(db, employeeId, now) {
  const existing = db.prepare(`
    SELECT a.status, a.review_status AS reviewStatus,
           e.proposed_joining_date AS dateOfJoining
    FROM employee_agreements a
    JOIN employees e ON e.id = a.employee_id
    WHERE a.employee_id = ?
  `).all(employeeId);
  return existing.some((row) => {
    const status = agreementStatus(row, now);
    return status === "sent" || status === "pending" || status === "submitted" ||
      (status === "done" && row.reviewStatus === "approved");
  });
}

export function companyAgreementService({
  method,
  path,
  body,
  context,
  db,
  requireUser,
  requireRole,
  getEmployeeForUser,
  requiredPositiveInteger,
  validateUploadedDataUrl,
  encryptPayload,
  decryptPayload,
  withTransaction,
  audit,
  notifyUser,
  fail,
  timestamp,
  validDate,
}) {
  const employeeAgreementDetailMatch = path.match(/^\/api\/me\/agreements\/(\d+)$/);
  const employeeAgreementSubmitMatch = path.match(/^\/api\/me\/agreements\/(\d+)\/submit$/);
  const adminAgreementDetailMatch = path.match(/^\/api\/employees\/(\d+)\/agreements\/(\d+)$/);
  const adminAgreementApproveMatch = path.match(/^\/api\/employees\/(\d+)\/agreements\/(\d+)\/approve$/);
  const adminAgreementDeleteMatch = path.match(/^\/api\/employees\/(\d+)\/agreements\/(\d+)$/);

  if (method === "GET" && path === "/api/company-agreements") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const now = timestamp();
    expireAgreements(db, now);
    const templates = db.prepare(`
      SELECT id, employment_type AS employmentType, version, original_name AS originalName,
             size_bytes AS sizeBytes, created_at AS updatedAt
      FROM company_agreement_templates
      WHERE is_current = 1
      ORDER BY employment_type
    `).all();
    const employees = db.prepare(`
      SELECT e.id, e.employee_id AS employeeId, e.full_name AS name,
             e.employment_type AS employmentType, e.position, d.name AS department,
             u.email
      FROM employees e
      JOIN users u ON u.id = e.user_id
      LEFT JOIN departments d ON d.id = e.department_id
      WHERE u.role = 'employee' AND u.active = 1 AND u.restricted_at IS NULL
        AND e.archived_at IS NULL
      ORDER BY e.full_name COLLATE NOCASE
    `).all();
    const pendingAssignments = employees.filter((employee) => !hasCurrentAgreement(db, employee.id, now));
    const agreements = db.prepare(`
      SELECT a.id, a.employee_id AS employeeId, e.full_name AS employeeName,
             e.employee_id AS employeeCode, e.photo_url AS photoUrl, u.email, t.employment_type AS employmentType,
             e.position, d.name AS department, a.status,
             a.review_status AS reviewStatus, a.sent_at AS sentAt,
             a.deadline_started_at AS deadlineStartedAt, a.due_at AS dueAt,
             a.completed_at AS completedAt, a.submitted_at AS submittedAt,
             a.approved_at AS approvedAt, t.original_name AS templateName,
             t.version AS templateVersion, e.proposed_joining_date AS dateOfJoining
      FROM employee_agreements a
      JOIN employees e ON e.id = a.employee_id
      JOIN users u ON u.id = e.user_id
      JOIN company_agreement_templates t ON t.id = a.template_id
      LEFT JOIN departments d ON d.id = e.department_id
      ORDER BY a.id DESC
      LIMIT 200
    `).all().map((row) => mapAgreement(row, now));
    const counts = { pending: 0, sent: 0, submitted: 0, done: 0, expired: 0 };
    for (const row of db.prepare(`
      SELECT a.status, a.review_status AS reviewStatus,
             e.proposed_joining_date AS dateOfJoining
      FROM employee_agreements a
      JOIN employees e ON e.id = a.employee_id
    `).all()) {
      counts[agreementStatus(row, now)] += 1;
    }
    return { status: 200, body: { templates, employees, pendingAssignments, agreements, counts } };
  }

  if (method === "POST" && path === "/api/company-agreements/templates") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    if (!Array.isArray(body.templates) || body.templates.length !== 2) {
      fail(400, "Upload exactly one employee agreement and one intern agreement together.");
    }
    const templateMap = new Map();
    for (const item of body.templates) {
      if (!item || !["employee", "intern"].includes(item.employmentType)) {
        fail(400, "Each agreement must be assigned to Employee or Intern.");
      }
      if (templateMap.has(item.employmentType)) {
        fail(400, "Upload exactly one agreement for each employment type.");
      }
      const field = item.employmentType === "intern" ? "Intern agreement" : "Employee agreement";
      const originalName = safeFileName(item.originalName, field, fail);
      let validated;
      try {
        validated = validateUploadedDataUrl(item.dataUrl, {
          allowPdf: true,
          maxBytes: MAX_AGREEMENT_PDF_BYTES,
          fieldLabel: field,
        });
      } catch (error) {
        fail(400, error instanceof Error ? error.message : `${field} must be a valid PDF (max 2 MB).`);
      }
      if (validated.mimeType !== "application/pdf") fail(400, `${field} must be a PDF.`);
      templateMap.set(item.employmentType, { originalName, validated });
    }
    if (!templateMap.has("employee") || !templateMap.has("intern")) {
      fail(400, "Upload one employee agreement and one intern agreement.");
    }

    const createdAt = timestamp();
    const savedTemplates = withTransaction(() => {
      const insert = db.prepare(`
        INSERT INTO company_agreement_templates(
          employment_type, version, original_name, mime_type, size_bytes,
          encrypted_content, uploaded_by, is_current, created_at
        ) VALUES (?, ?, ?, 'application/pdf', ?, ?, ?, 1, ?)
      `);
      const saved = [];
      for (const employmentType of ["employee", "intern"]) {
        const { originalName, validated } = templateMap.get(employmentType);
        db.prepare("UPDATE company_agreement_templates SET is_current = 0 WHERE employment_type = ? AND is_current = 1")
          .run(employmentType);
        const version = Number(db.prepare(`
          SELECT COALESCE(MAX(version), 0) + 1 AS nextVersion
          FROM company_agreement_templates WHERE employment_type = ?
        `).get(employmentType).nextVersion);
        const result = insert.run(
          employmentType,
          version,
          originalName,
          validated.sizeBytes,
          encryptPayload({ dataUrl: validated.dataUrl }),
          user.user_id,
          createdAt,
        );
        saved.push({ id: Number(result.lastInsertRowid), employmentType, version, originalName });
      }
      audit(user.user_id, "company_agreement.templates_uploaded", "company_agreement_template", createdAt);
      return saved;
    });
    return { status: 201, body: { ok: true, templates: savedTemplates } };
  }

  if (method === "POST" && path === "/api/company-agreements/send") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(body.employeeId, "Employee ID");
    const employmentType = body.employmentType;
    if (!["employee", "intern"].includes(employmentType)) {
      fail(400, "Choose Employee or Intern for the agreement.");
    }
    const now = timestamp();
    expireAgreements(db, now);
    const employee = db.prepare(`
      SELECT e.id, e.employment_type AS employmentType, e.full_name AS name,
             u.id AS userId
      FROM employees e
      JOIN users u ON u.id = e.user_id
      WHERE e.id = ? AND u.role = 'employee' AND u.active = 1
        AND u.restricted_at IS NULL AND e.archived_at IS NULL
    `).get(employeeId);
    if (!employee) fail(404, "Active employee or intern not found.");
    if (employee.employmentType !== employmentType) {
      fail(409, "The selected position does not match this employee's profile.");
    }
    const templateId = db.prepare(`
      SELECT id FROM company_agreement_templates
      WHERE employment_type = ? AND is_current = 1
    `).get(employmentType)?.id;
    if (!templateId) {
      fail(409, `Upload the current ${employmentType} agreement template before assigning it.`);
    }
    let agreementId;
    withTransaction(() => {
      if (hasCurrentAgreement(db, employee.id, now)) {
        fail(409, "This employee already has an active agreement.");
      }
      const result = db.prepare(`
        INSERT INTO employee_agreements(
          employee_id, template_id, assigned_by, status, sent_at, created_at
        ) VALUES (?, ?, ?, 'sent', ?, ?)
      `).run(employee.id, templateId, user.user_id, now, now);
      agreementId = Number(result.lastInsertRowid);
      audit(user.user_id, "company_agreement.sent", "employee_agreement", agreementId);
      notifyUser(
        employee.userId,
        "agreement",
        "Company agreement assigned",
        `Your ${employee.employmentType} agreement is ready to review in the portal. The 48-hour completion window begins at your next check-in.`,
        employee.id,
        { kind: "company_agreement", agreementId },
      );
    });
    return { status: 201, body: { ok: true, agreementId } };
  }

  if (method === "POST" && path === "/api/company-agreements/send-all") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    expireAgreements(db, timestamp());
    const templates = new Map(db.prepare(`
      SELECT id, employment_type AS employmentType
      FROM company_agreement_templates
      WHERE is_current = 1
    `).all().map((template) => [template.employmentType, template.id]));
    if (!templates.has("employee") || !templates.has("intern")) {
      fail(409, "Upload both the employee and intern agreement templates before sending agreements.");
    }
    const recipients = db.prepare(`
      SELECT e.id, e.employment_type AS employmentType, e.full_name AS name, u.id AS userId
      FROM employees e
      JOIN users u ON u.id = e.user_id
      WHERE u.role = 'employee' AND u.active = 1 AND u.restricted_at IS NULL
        AND e.archived_at IS NULL AND e.employment_type IN ('employee', 'intern')
      ORDER BY e.id
    `).all();
    const sentAt = timestamp();
    const result = withTransaction(() => {
      const insert = db.prepare(`
        INSERT INTO employee_agreements(
          employee_id, template_id, assigned_by, status, sent_at, created_at
        ) VALUES (?, ?, ?, 'sent', ?, ?)
      `);
      let sent = 0;
      let skipped = 0;
      for (const employee of recipients) {
        if (hasCurrentAgreement(db, employee.id, sentAt)) {
          skipped += 1;
          continue;
        }
        const inserted = insert.run(
          employee.id,
          templates.get(employee.employmentType),
          user.user_id,
          sentAt,
          sentAt,
        );
        audit(user.user_id, "company_agreement.sent", "employee_agreement", Number(inserted.lastInsertRowid));
        notifyUser(
          employee.userId,
          "agreement",
          "Company agreement assigned",
          `Your ${employee.employmentType} agreement is ready to review in the portal. The 48-hour completion window begins at your next check-in.`,
          employee.id,
          { kind: "company_agreement", agreementId: Number(inserted.lastInsertRowid) },
        );
        sent += 1;
      }
      audit(user.user_id, "company_agreements.sent_to_all", "company_agreement", sentAt, { sent, skipped });
      return { sent, skipped };
    });
    return { status: 200, body: { ok: true, ...result } };
  }

  if (method === "GET" && path === "/api/me/agreements") {
    const user = requireUser(context);
    requireRole(user, "employee");
    const employee = getEmployeeForUser(user);
    const now = timestamp();
    expireAgreements(db, now);
    return { status: 200, body: { agreements: getEmployeeAgreementRows(db, employee.id, now) } };
  }

  if (method === "GET" && employeeAgreementDetailMatch) {
    const user = requireUser(context);
    requireRole(user, "employee");
    const employee = getEmployeeForUser(user);
    const agreementId = requiredPositiveInteger(employeeAgreementDetailMatch[1], "Agreement ID");
    const now = timestamp();
    expireAgreements(db, now);
    const row = getAgreement(db, agreementId, employee.id, fail);
    return { status: 200, body: buildAgreementDetail(row, decryptPayload, now) };
  }

  if (method === "POST" && employeeAgreementSubmitMatch) {
    const user = requireUser(context);
    requireRole(user, "employee");
    const employee = getEmployeeForUser(user);
    const agreementId = requiredPositiveInteger(employeeAgreementSubmitMatch[1], "Agreement ID");
    const now = timestamp();
    expireAgreements(db, now);
    const row = getAgreement(db, agreementId, employee.id, fail);
    if (row.status === "done") fail(409, "This agreement has already been completed.");
    if (row.status === "expired") fail(410, "This agreement expired. Please contact HR for a new copy.");
    const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
    const employeeCode = typeof body.employeeId === "string" ? body.employeeId.trim() : "";
    if (!fullName || fullName.length > 160) fail(400, "Enter your employee name (up to 160 characters).");
    if (!employeeCode || employeeCode.length > 40) fail(400, "Enter your employee ID (up to 40 characters).");
    if (fullName.replace(/\s+/g, " ").toLowerCase() !== row.employeeName.replace(/\s+/g, " ").toLowerCase()) {
      fail(400, "Enter your employee name as shown in your profile.");
    }
    if (employeeCode.toUpperCase() !== row.employeeCode.toUpperCase()) {
      fail(400, "Enter your employee ID as shown in your profile.");
    }
    const address = typeof body.address === "string" ? body.address.trim() : "";
    if (!address || address.length > 600) fail(400, "Enter a residential address up to 600 characters.");
    if (body.readAndUnderstood !== true || body.acceptedTerms !== true) {
      fail(400, "Confirm both agreement acknowledgements before submitting.");
    }
    let signature;
    try {
      signature = validateUploadedDataUrl(body.signatureDataUrl, {
        allowPdf: false,
        maxBytes: MAX_SIGNATURE_BYTES,
        fieldLabel: "Signature image",
      });
    } catch (error) {
      fail(400, error instanceof Error ? error.message : "Upload a valid signature image (max 2 MB).");
    }
    if (!signature.mimeType.startsWith("image/")) fail(400, "Upload a PNG, JPG, or WebP signature image.");

    const completion = {
      fullName,
      employeeId: employeeCode,
      address,
      email: row.email,
      position: row.position,
      department: row.department ?? "",
      dateOfJoining: row.dateOfJoining,
      readAndUnderstood: true,
      acceptedTerms: true,
      signatureDataUrl: signature.dataUrl,
      completedAt: now,
    };
    withTransaction(() => {
      const result = db.prepare(`
        UPDATE employee_agreements
        SET status = 'done', review_status = 'submitted',
            submitted_at = ?, completed_at = ?, response_enc = ?
        WHERE id = ? AND employee_id = ? AND status IN ('sent', 'pending')
          AND (due_at IS NULL OR due_at > ?)
      `).run(now, now, encryptPayload(completion), agreementId, employee.id, now);
      if (result.changes !== 1) fail(409, "This agreement is no longer available for completion.");
      audit(user.user_id, "company_agreement.submitted", "employee_agreement", agreementId);
      const assignedBy = db.prepare("SELECT assigned_by AS userId FROM employee_agreements WHERE id = ?")
        .get(agreementId)?.userId;
      if (assignedBy) {
        notifyUser(
          assignedBy,
          "agreement_completed",
          "Agreement awaiting company approval",
          `${row.employeeName} submitted the ${row.employmentType} company agreement for authorized signatory review.`,
          employee.id,
          { kind: "company_agreement_submitted", agreementId },
        );
      }
      return result;
    });
    return { status: 200, body: { ok: true, status: "done", reviewStatus: "submitted", submittedAt: now } };
  }

  if (method === "POST" && adminAgreementApproveMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(adminAgreementApproveMatch[1], "Employee ID");
    const agreementId = requiredPositiveInteger(adminAgreementApproveMatch[2], "Agreement ID");
    const row = getAgreement(db, agreementId, employeeId, fail);
    if (row.status !== "done" || row.reviewStatus !== "submitted") {
      fail(409, "Only employee-submitted agreements awaiting review can be approved.");
    }
    const authorizedSignatory = typeof body.authorizedSignatory === "string" ? body.authorizedSignatory.trim() : "";
    const designation = typeof body.designation === "string" ? body.designation.trim() : "";
    if (!authorizedSignatory || authorizedSignatory.length > 160) {
      fail(400, "Enter the authorized signatory name (up to 160 characters).");
    }
    if (!designation || designation.length > 120) {
      fail(400, "Enter the signatory designation (up to 120 characters).");
    }
    const approvalDate = validDate(body.approvalDate, "Approval date");
    let signature;
    try {
      signature = validateUploadedDataUrl(body.signatureDataUrl, {
        allowPdf: false,
        maxBytes: MAX_SIGNATURE_BYTES,
        fieldLabel: "Authorized signatory signature",
      });
    } catch (error) {
      fail(400, error instanceof Error ? error.message : "Upload a valid authorized signatory signature image.");
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(signature.mimeType)) {
      fail(400, "Upload a PNG, JPG, or WebP authorized signatory signature image.");
    }

    const now = timestamp();
    const approval = {
      authorizedSignatory,
      designation,
      approvalDate,
      signatureDataUrl: signature.dataUrl,
      approvedAt: now,
    };
    withTransaction(() => {
      const result = db.prepare(`
        UPDATE employee_agreements
        SET review_status = 'approved', approval_enc = ?, approved_at = ?, approved_by = ?
        WHERE id = ? AND employee_id = ? AND status = 'done' AND review_status = 'submitted'
      `).run(encryptPayload(approval), now, user.user_id, agreementId, employeeId);
      if (result.changes !== 1) fail(409, "This agreement is no longer awaiting approval.");
      audit(user.user_id, "company_agreement.approved", "employee_agreement", agreementId);
      notifyUser(
        row.userId,
        "agreement",
        "Company agreement approved",
        "Your agreement has been signed by the authorized company representative and is ready to view.",
        employeeId,
        { kind: "company_agreement_approved", agreementId },
      );
    });
    return { status: 200, body: { ok: true, status: "done", reviewStatus: "approved", approvedAt: now } };
  }

  if (method === "GET" && adminAgreementDetailMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(adminAgreementDetailMatch[1], "Employee ID");
    const agreementId = requiredPositiveInteger(adminAgreementDetailMatch[2], "Agreement ID");
    const now = timestamp();
    expireAgreements(db, now);
    const row = getAgreement(db, agreementId, employeeId, fail);
    return { status: 200, body: buildAgreementDetail(row, decryptPayload, now) };
  }

  if (method === "DELETE" && adminAgreementDeleteMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(adminAgreementDeleteMatch[1], "Employee ID");
    const agreementId = requiredPositiveInteger(adminAgreementDeleteMatch[2], "Agreement ID");
    const agreement = db.prepare(`
      SELECT a.id, u.id AS userId
      FROM employee_agreements a
      JOIN employees e ON e.id = a.employee_id
      JOIN users u ON u.id = e.user_id
      WHERE a.id = ? AND a.employee_id = ?
    `).get(agreementId, employeeId);
    if (!agreement) fail(404, "Company agreement not found.");
    withTransaction(() => {
      const notifications = db.prepare(`
        SELECT id, metadata_json AS metadataJson
        FROM notifications
        WHERE user_id = ? AND category IN ('agreement', 'agreement_completed')
      `).all(agreement.userId);
      for (const notification of notifications) {
        let metadata;
        try {
          metadata = JSON.parse(notification.metadataJson || "null");
        } catch {
          continue;
        }
        if (Number(metadata?.agreementId) === agreementId) {
          db.prepare("DELETE FROM notifications WHERE id = ? AND user_id = ?")
            .run(notification.id, agreement.userId);
        }
      }
      db.prepare("DELETE FROM employee_agreements WHERE id = ? AND employee_id = ?")
        .run(agreementId, employeeId);
      audit(user.user_id, "company_agreement.deleted", "employee_agreement", agreementId);
    });
    return { status: 200, body: { ok: true, id: agreementId } };
  }

  if (method === "GET" && /^\/api\/employees\/\d+\/company-agreements$/.test(path)) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(path.split("/")[3], "Employee ID");
    const employee = db.prepare("SELECT id FROM employees WHERE id = ?").get(employeeId);
    if (!employee) fail(404, "Employee not found.");
    const now = timestamp();
    expireAgreements(db, now);
    return { status: 200, body: { agreements: getEmployeeAgreementRows(db, employeeId, now) } };
  }

  return undefined;
}
