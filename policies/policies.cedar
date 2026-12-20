// Access policy for the Chara finance app. See schema.cedarschema for the model.
// Emails are compared lowercase here; RLS lowercases both sides.

// ---------------------------------------------------------------- finance
// admin-finance runs the money side and assigns roles.
@id("finance-all")
permit (principal in Role::"finance", action, resource);

// Signing belongs to pastors alone, finance included. Enforced in the database
// by the enforce_pastor_signature trigger.
@id("only-pastors-sign")
forbid (principal, action in [Action::"signRequest", Action::"useApprovals"], resource)
unless { principal in Role::"pastor" };

// ---------------------------------------------------------------- pastor
@id("pastor-read")
permit (
  principal in Role::"pastor",
  action in [Action::"submitRequest", Action::"useApprovals", Action::"viewAuditLog",
             Action::"viewAllRequests", Action::"readRequest", Action::"readLineItem",
             Action::"viewGiving", Action::"viewOfferingTotals", Action::"logOfferings",
             Action::"viewBudget", Action::"manageBudget", Action::"readGroupSpending",
             Action::"manageRoles", Action::"manageLifeGroups",
             Action::"takeAttendance", Action::"viewAttendance"],
  resource
);

// Pastors add people and assign roles, but the finance role stays with finance:
// they cannot grant or remove it, nor reset a finance member's password.
@id("pastor-grant-roles")
permit (principal in Role::"pastor", action == Action::"grantRole", resource)
when { resource != Role::"finance" };

@id("pastor-reset-passwords")
permit (principal in Role::"pastor", action == Action::"resetPassword", resource)
unless { resource in Role::"finance" };

// Approval happens before finance reviews it.
@id("pastor-sign")
permit (principal in Role::"pastor", action == Action::"signRequest", resource)
when { resource.status == "requested" };

// ---------------------------------------------------------------- leader
// The leadership team sees all spending and helps set the budget, but files
// and changes no requests. Offerings: the weekly totals, never who gave.
@id("leader-read")
permit (
  principal in Role::"leader",
  action in [Action::"viewAllRequests", Action::"readRequest", Action::"readLineItem",
             Action::"viewOfferingTotals", Action::"viewBudget", Action::"manageBudget",
             Action::"readGroupSpending", Action::"manageLifeGroups", Action::"takeAttendance", Action::"viewAttendance"],
  resource
);

// ---------------------------------------------------------------- life group leader
@id("lg-leader-page")
permit (principal in Role::"lg_leader", action == Action::"viewLifeGroupSpending", resource);

// Their own group's receipts, without the rest of the request (payee address etc.).
@id("lg-leader-own-group")
permit (principal, action in [Action::"readLineItem", Action::"readGroupSpending"], resource)
when { resource has lifeGroup && principal in resource.lifeGroup };

// ---------------------------------------------------------------- category budget viewer
// Ministry leads given one or more categories for a year: that plan and that
// spending (payee name, never the address). Enforced by budget_viewers RLS and
// category_spending().
@id("budget-viewer-page")
permit (principal in Role::"budget_viewer", action == Action::"viewMyBudget", resource);

@id("budget-viewer-own-category")
permit (principal, action == Action::"readGroupSpending", resource)
when { resource has category && principal in resource.category };

// ---------------------------------------------------------------- welcoming team
// Each Sunday the welcoming team (often the shared welcoming@ login) checks people
// off and sees who has been coming. Nothing about money. Enforced by
// takes_attendance() / sees_attendance() RLS on attendees and attendance.
@id("welcomer-attendance")
permit (
  principal in Role::"welcomer",
  action in [Action::"takeAttendance", Action::"viewAttendance"],
  resource
);

// ---------------------------------------------------------------- submitting
@id("submitters-submit")
permit (principal in Role::"submitter", action == Action::"submitRequest", resource);

// File under your own account and your own email.
@id("file-own-request")
permit (principal, action == Action::"createRequest", resource)
when {
  (principal in Role::"submitter" || principal in Role::"pastor") &&
  resource.status == "requested" &&
  resource has owner && resource.owner == principal &&
  resource.submitterEmail == principal.email
};

// Your own requests: always visible, editable until finance picks them up.
// Deliberately no role check, so revoking access does not hide what you filed.
@id("owner-read")
permit (principal, action == Action::"readRequest", resource)
when { resource has owner && resource.owner == principal };

@id("owner-read-items")
permit (principal, action == Action::"readLineItem", resource)
when { resource.request has owner && resource.request.owner == principal };

@id("owner-edit")
permit (principal, action == Action::"editRequest", resource)
when { resource has owner && resource.owner == principal && resource.status == "requested" };

// ---------------------------------------------------------------- legacy shared logins
// finance.user@ and friends keep exactly what they had before RBAC, until retired.
// Their mapped role (submitter / pastor / finance) applies on top of this.
@id("legacy-read")
permit (
  principal,
  action in [Action::"submitRequest", Action::"viewAllRequests", Action::"readRequest", Action::"readLineItem"],
  resource
)
when { principal.legacyShared };

@id("legacy-file")
permit (principal, action == Action::"createRequest", resource)
when { principal.legacyShared && resource.status == "requested" &&
       resource has owner && resource.owner == principal };

@id("legacy-edit")
permit (principal, action == Action::"editRequest", resource)
when { principal.legacyShared && resource.status == "requested" };
