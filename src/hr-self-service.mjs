import { validateUploadedDataUrl } from "./domain.mjs";

const MAX_PROFILE_PHOTO_BYTES = 2 * 1024 * 1024;

function validateProfilePhoto(value, fail) {
  if (value === null || value === "") return null;
  if (typeof value !== "string") fail(400, "Please upload a valid PNG, JPG, or WebP image (max 2 MB).");
  if (!value.trim()) return null;
  try {
    return validateUploadedDataUrl(value, {
      allowPdf: false,
      maxBytes: MAX_PROFILE_PHOTO_BYTES,
      fieldLabel: "Profile image",
    }).dataUrl;
  } catch (error) {
    fail(400, error instanceof Error ? error.message : "Please upload a valid PNG, JPG, or WebP image (max 2 MB).");
  }
}

// Employee self-service endpoints. Existing payroll policy is intentionally unchanged.
export function employeeSelfService({
  method, path, body, context, db, requireUser, getEmployeeForUser, fail,
  validDate, countWorkingDays, withTransaction, audit, notifyUser, queueEmail,
  currentDateInZone, timestamp, searchParams,
}) {
  if (!["/api/me/profile", "/api/me/profile/photo", "/api/personal-leave", "/api/personal-leave/quota"].includes(path)) return undefined;
  const user = requireUser(context);
  const findEmployee = () => db.prepare("SELECT * FROM employees WHERE user_id = ?").get(user.user_id);
  const ensureEmployeeForProfile = () => {
    const existing = findEmployee();
    if (existing) return existing;
    const roleLabel = user.role === "ceo" ? "Chief Executive Officer" : user.role === "hr" ? "Human Resources" : "Team Member";
    const empCode = `MM-ADMIN-${user.user_id}`;
    const today = currentDateInZone();
    db.prepare(`
      INSERT INTO employees (user_id, employee_id, full_name, employment_type, position, proposed_joining_date)
      VALUES (?, ?, ?, 'employee', ?, ?)
    `).run(user.user_id, empCode, user.name || user.email, roleLabel, today);
    return findEmployee();
  };

  if (method === "GET" && path === "/api/me/profile") {
    const employee = findEmployee();
    if (!employee) {
      return { status: 200, body: {
        employeeId: user.employee_id || `MM-ADMIN-${user.user_id}`,
        fullName: user.name || user.email,
        email: user.email,
        position: user.role === "ceo" ? "Chief Executive Officer" : user.role,
        photoUrl: null,
        phone: "", address: "",
        emergencyName: "", emergencyRelationship: "",
        emergencyPhone: "", updatedAt: null,
      } };
    }
    const row = db.prepare("SELECT phone, address, emergency_name AS emergencyName, emergency_relationship AS emergencyRelationship, emergency_phone AS emergencyPhone, updated_at AS updatedAt FROM employee_self_profiles WHERE employee_id=?").get(employee.id);
    return { status: 200, body: {
      employeeId: employee.employee_id, fullName: employee.full_name,
      email: user.email, position: employee.position,
      photoUrl: employee.photo_url ?? null,
      phone: row?.phone ?? "", address: row?.address ?? "",
      emergencyName: row?.emergencyName ?? "", emergencyRelationship: row?.emergencyRelationship ?? "",
      emergencyPhone: row?.emergencyPhone ?? "", updatedAt: row?.updatedAt ?? null,
    } };
  }
  if (method === "POST" && path === "/api/me/profile/photo") {
    const photoUrl = validateProfilePhoto(body.photoUrl ?? null, fail);
    withTransaction(() => {
      const employee = ensureEmployeeForProfile();
      db.prepare("UPDATE employees SET photo_url = ? WHERE id = ?").run(photoUrl, employee.id);
      audit(
        user.user_id,
        photoUrl ? "employee.profile_photo_updated" : "employee.profile_photo_removed",
        "employee",
        employee.id,
      );
    });
    return { status: 200, body: { ok: true, photoUrl } };
  }
  if (method === "POST" && path === "/api/me/profile") {
    const clean = (key, max) => {
      if (typeof body[key] !== "string" || body[key].length > max) fail(400, `${key} is invalid.`);
      return body[key].trim();
    };
    const phone = clean("phone", 20);
    const address = clean("address", 600);
    const emergencyName = clean("emergencyName", 100);
    const emergencyRelationship = clean("emergencyRelationship", 50);
    const emergencyPhone = clean("emergencyPhone", 20);
    for (const number of [phone, emergencyPhone]) {
      if (number && !/^\+?[0-9 ()-]{7,20}$/.test(number)) fail(400, "Provide a valid contact phone number.");
    }
    const updatedAt = timestamp();
    withTransaction(() => {
      const employee = ensureEmployeeForProfile();
      db.prepare(`INSERT INTO employee_self_profiles
        (employee_id,phone,address,emergency_name,emergency_relationship,emergency_phone,updated_at)
        VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(employee_id) DO UPDATE SET phone=excluded.phone,address=excluded.address,
          emergency_name=excluded.emergency_name,emergency_relationship=excluded.emergency_relationship,
          emergency_phone=excluded.emergency_phone,updated_at=excluded.updated_at
      `).run(employee.id,phone,address,emergencyName,emergencyRelationship,emergencyPhone,updatedAt);
      audit(user.user_id,"employee.self_profile_updated","employee",employee.id);
    });
    return { status: 200, body: { ok: true, updatedAt } };
  }
  const employee = getEmployeeForUser(user);
  if (method === "GET" && path === "/api/personal-leave/quota") {
    const requestedYear = searchParams?.get("year");
    if (requestedYear && !/^(20[2-9][0-9]|21[0-9][0-9])$/.test(requestedYear)) {
      fail(400, "Choose a valid leave calendar year.");
    }
    const year = requestedYear || currentDateInZone().slice(0,4);
    const used = db.prepare(`SELECT COUNT(*) AS total FROM leave_requests
      WHERE employee_id=? AND exemption_day=1 AND status='approved' AND substr(start_date,1,4)=?`
    ).get(employee.id,year).total;
    return { status: 200, body: { year:Number(year),entitled:1,used,remaining:Math.max(0,1-used) } };
  }
  if (method === "POST" && path === "/api/personal-leave") {
    const labels = { personal:"Personal work",medical:"Medical / health",family:"Family function",
      emergency:"Emergency",travel:"Travel",festival:"Festival / occasion",other:"Other" };
    const category = body.reasonCategory;
    if (typeof category !== "string" || !Object.hasOwn(labels,category)) fail(400,"Select a reason for leave.");
    const details = typeof body.details === "string" ? body.details.trim() : "";
    if (details.length>1000 || (category==="other" && details.length<3)) fail(400,"Provide a valid reason (up to 1,000 characters).");
    const startDate=validDate(body.startDate,"Start date");
    const endDate=validDate(body.endDate,"End date");
    if (startDate>endDate) fail(400,"End date must be after start date.");
    if (startDate.slice(0,4)!==endDate.slice(0,4)) fail(400,"Submit separate requests for different calendar years.");
    const holidays=new Set(db.prepare("SELECT holiday_date FROM company_holidays").all().map(row=>row.holiday_date));
    const workingDays=countWorkingDays(startDate,endDate,holidays);
    if (workingDays<1) fail(400,"The selected period has no working days.");
    const result=withTransaction(()=>{
      const overlap=db.prepare(`SELECT 1 FROM leave_requests
        WHERE employee_id=? AND status IN ('pending','approved') AND start_date<=? AND end_date>=?
        LIMIT 1`).get(employee.id,endDate,startDate);
      if(overlap) fail(409,"The dates overlap an existing leave request.");
      const used=db.prepare(`SELECT COUNT(*) AS total FROM leave_requests WHERE employee_id=?
        AND exemption_day=1 AND status='approved' AND substr(start_date,1,4)=?`
      ).get(employee.id,startDate.slice(0,4)).total;
      const exemption=workingDays===1 && used===0;
      db.prepare("INSERT OR IGNORE INTO leave_types(name,paid,active) VALUES ('Personal leave request',0,1)").run();
      const categoryRow=db.prepare("SELECT id FROM leave_types WHERE name='Personal leave request' AND active=1").get();
      if(!categoryRow) fail(503,"Personal leave policy is not configured.");
      const status=exemption?"approved":"pending";
      const reason=details?`${labels[category]}: ${details}`:labels[category];
      const inserted=db.prepare(`INSERT INTO leave_requests
        (employee_id,leave_type_id,start_date,end_date,reason,working_days_count,
         pay_treatment,requires_ceo_approval,excess_days,policy_mode,reason_category,exemption_day,status)
        VALUES (?,?,?,?,?,?,NULL,?,0,'personal',?,?,?)`
      ).run(employee.id,categoryRow.id,startDate,endDate,reason,workingDays,exemption?0:1,category,exemption?1:0,status);
      const id=Number(inserted.lastInsertRowid);
      audit(user.user_id,exemption?"leave.annual_exemption_applied":"leave.personal_requested","leave_request",id);

      const dateText=startDate===endDate?startDate:`${startDate} to ${endDate}`;
      const dayUnit=workingDays===1?"working day":"working days";
      const leaveMeta={
        leaveRequestId:id,
        startDate,
        endDate,
        workingDays,
        reasonCategory:category,
        reasonLabel:labels[category],
        details:details||labels[category],
        exemption,
      };
      const empBadge=employee.employee_id?` (${employee.employee_id})`:"";
      const detailSuffix=details?` — ${details}`:"";

      if(exemption){
        notifyUser(
          user.user_id,
          "leave",
          "Annual exemption recorded",
          `Your annual exemption day (${labels[category]}) on ${dateText} has been recorded.`,
          employee.id,
          leaveMeta,
        );
      }

      const recipientUsers=new Map();
      for(const reviewer of db.prepare("SELECT id, email, role FROM users WHERE role IN ('ceo', 'hr') AND active=1").all()){
        if(reviewer.id!==user.user_id) recipientUsers.set(reviewer.id,reviewer);
      }
      if(employee.team_id){
        for(const lead of db.prepare(`
          SELECT DISTINCT u.id, u.email, u.role
          FROM users u
          JOIN employees e ON e.user_id=u.id
          LEFT JOIN team_members tm ON tm.employee_id=e.id
          WHERE u.active=1 AND u.role='team_lead' AND (e.team_id=? OR tm.team_id=?)
        `).all(employee.team_id,employee.team_id)){
          if(lead.id!==user.user_id) recipientUsers.set(lead.id,lead);
        }
      }

      for(const recipient of recipientUsers.values()){
        const titleText=exemption
          ?"Leave exemption logged"
          :recipient.role==="ceo"
          ?"Personal leave awaiting CEO approval"
          :"Team leave request submitted";
        const msgText=exemption
          ?`${employee.full_name}${empBadge} applied for a 1-day annual exemption (${labels[category]}) on ${dateText}${detailSuffix}.`
          :`${employee.full_name}${empBadge} requested ${labels[category]} for ${dateText} (${workingDays} ${dayUnit})${detailSuffix}.`;
        notifyUser(recipient.id,"leave",titleText,msgText,employee.id,leaveMeta);
        if((recipient.role==="ceo" || recipient.role==="hr") && recipient.email){
          queueEmail(
            recipient.email,
            `MetaMinds | Leave Request - ${employee.full_name}${empBadge}`,
            `${employee.full_name}${empBadge} (Role: ${user.role}) submitted a ${labels[category]} request from ${startDate} to ${endDate} (${workingDays} ${dayUnit})${details ? ` - ${details}` : ""}. Status: ${status}. Review it in MetaMinds.`,
          );
        }
      }
      const hasAdminRecipient = Array.from(recipientUsers.values()).some(
        (r) => (r.role === "ceo" || r.role === "hr") && r.email
      );
      if(!hasAdminRecipient && user.role !== "ceo"){
        queueEmail(
          "support.metaminds@gmail.com",
          `MetaMinds | Leave Request - ${employee.full_name}${empBadge}`,
          `${employee.full_name}${empBadge} (Role: ${user.role}) submitted a ${labels[category]} request from ${startDate} to ${endDate} (${workingDays} ${dayUnit})${details ? ` - ${details}` : ""}. Status: ${status}. Review it in MetaMinds.`,
        );
      }
            return {id,status,exemption,workingDays};
    });
    return {status:201,body:result};
  }
  fail(405,"Method not allowed.");
}
