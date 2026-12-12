"""Màn «Phân quyền chấm công» — ai chấm công được cho phòng/tổ nào, sửa trên cây phòng ban.

Không có bảng riêng: đọc/ghi đúng User Permission (Department) chuẩn của Frappe, nên màn
«Quyền người dùng» cũ và màn này không bao giờ nói khác nhau. Quyền cấp từ đây chỉ áp cho
Chấm công (`applicable_for = Attendance`) — cấp kiểu «mọi loại chứng từ» sẽ thu hẹp hơn 25
màn khác có ô Phòng ban của người đó (anh Long chốt 12/12/2026).

Phạm vi tính bằng utils/pham_vi.py — cùng hàm bảng công dùng — kể cả khi tính thử ảnh hưởng
của việc chuyển một tổ sang nhánh khác.
"""

import frappe
from frappe.utils import cint

from attendance_matrix.attendance_matrix.utils import pham_vi as luat
from attendance_matrix.attendance_matrix.utils import quyen

VAI_MO_MAN = ("System Manager", "HR Manager")
# Vai toàn công ty mà màn này được phép gỡ. System Manager là quản trị hệ thống — không gỡ từ đây.
VAI_GO_DUOC = ("HR User", "HR Manager")


def _gac():
	if set(frappe.get_roles()) & set(VAI_MO_MAN):
		return
	quyen.chan(
		tieu_de="Không mở được màn Phân quyền chấm công",
		niem_tin="Màn này quyết định ai được xem và sửa công của ai, nên chỉ quản trị mở được.",
		hien_trang="Tài khoản của anh/chị không có vai System Manager hay HR Manager.",
		phai_lam="nhờ quản trị cấp quyền chấm công giúp, hoặc xin vai HR Manager.",
		ai_lam_duoc=VAI_MO_MAN,
	)


def _ghi_lich_su(doctype, name, noi_dung):
	"""Một dòng lịch sử trên dòng thời gian của chứng từ: ai, lúc nào, làm gì."""
	# Ghi thẳng Comment: tải cả chứng từ User chỉ để gọi add_comment tốn ~25 ms mỗi lượt lưu.
	frappe.get_doc({
		"doctype": "Comment", "comment_type": "Info", "reference_doctype": doctype,
		"reference_name": name, "content": noi_dung,
	}).insert(ignore_permissions=True)


def _ten(user):
	return frappe.db.get_value("User", user, "full_name") or user


def _ho_so_cua(user):
	"""Các hồ sơ quyền của user — v15 một ô `role_profile_name`, v16 bảng `role_profiles`."""
	meta = frappe.get_meta("User")
	if meta.has_field("role_profiles"):
		return frappe.get_all("User Role Profile", filters={"parent": user}, pluck="role_profile")
	ten = frappe.db.get_value("User", user, "role_profile_name")
	return [ten] if ten else []


def _ho_so_khong_toan_cong_ty():
	vai = {}
	for p, r in frappe.db.sql("select parent, role from `tabHas Role` where parenttype='Role Profile'"):
		vai.setdefault(p, set()).add(r)
	return [
		{"name": p, "roles": sorted(vai.get(p, ()))}
		for p in frappe.get_all("Role Profile", pluck="name", order_by="name")
		if not vai.get(p, set()) & set(quyen.VAI_TOAN_CONG_TY)
	]


@frappe.whitelist()
def du_lieu():
	"""Mọi thứ màn cần, một lượt: cây, sĩ số, quyền, phạm vi từng người, người toàn công ty."""
	_gac()
	phong = frappe.get_all(
		"Department",
		fields=["name", "department_name", "parent_department", "is_group", "disabled", "lft"],
		order_by="lft asc", limit_page_length=0,
	)
	cay = {p.name: p.parent_department or None for p in phong}
	si_so = dict(frappe.db.sql(
		"select department, count(*) from tabEmployee where status='Active' group by department"
	))

	dong = frappe.get_all(
		"User Permission",
		filters={"allow": "Department"},
		or_filters=[["apply_to_all_doctypes", "=", 1], ["applicable_for", "=", "Attendance"]],
		fields=["name", "user", "for_value", "hide_descendants", "apply_to_all_doctypes", "applicable_for"],
		order_by="user, for_value", limit_page_length=0,
	)
	theo_nguoi = {}
	for d in dong:
		theo_nguoi.setdefault(d.user, []).append(d)

	tk = {u.name: u for u in frappe.get_all(
		"User", filters={"name": ["in", list(theo_nguoi) or [""]]}, fields=["name", "full_name", "enabled"])}
	nguoi = []
	for user, ds in theo_nguoi.items():
		u = tk.get(user) or {}
		vai = luat.toan_cong_ty(user)
		pv = luat.pham_vi(user, cay=cay, dong=ds)
		nguoi.append({
			"user": user,
			"ten": u.get("full_name") or user,
			"bat": cint(u.get("enabled")),
			"vai_toan_cong_ty": vai,
			"quyen": [{
				"name": d.name, "phong": d.for_value, "ca_nhanh": 0 if d.hide_descendants else 1,
				"moi_man": cint(d.apply_to_all_doctypes), "hong": d.for_value not in cay,
			} for d in ds],
			"pham_vi": pv,
			"so_nv": None if pv is None else sum(si_so.get(p, 0) for p in pv),
		})

	toan = []
	for user, ten, bat in frappe.db.sql(
		"""select distinct u.name, u.full_name, u.enabled from tabUser u
		join `tabHas Role` r on r.parent=u.name and r.parenttype='User'
		where r.role in %(vai)s and u.enabled=1 and u.user_type='System User'
		and u.name not in ('Administrator','Guest') order by u.full_name""",
		{"vai": quyen.VAI_TOAN_CONG_TY},
	):
		vai = luat.toan_cong_ty(user)
		toan.append({
			"user": user, "ten": ten or user, "vai": vai, "ho_so": _ho_so_cua(user),
			"quan_tri": "System Manager" in vai,
		})

	return {
		"phong": [{
			"name": p.name, "ten": p.department_name or p.name, "cha": p.parent_department or None,
			"nhom": cint(p.is_group), "tat": cint(p.disabled), "si_so": si_so.get(p.name, 0),
		} for p in phong],
		"nguoi": sorted(nguoi, key=lambda x: x["ten"]),
		"toan_cong_ty": toan,
		"ho_so_theo_phong": _ho_so_khong_toan_cong_ty(),
		"tong_nv": sum(si_so.values()),
	}


@frappe.whitelist()
def tim_nguoi(q=""):
	"""Gợi ý tài khoản đang bật để thêm người chấm (tên, email hoặc tên nhân viên)."""
	_gac()
	like = f"%{(q or '').strip()}%"
	ra = frappe.db.sql(
		"""select u.name, u.full_name, e.department from tabUser u
		left join tabEmployee e on e.user_id=u.name and e.status='Active'
		where u.enabled=1 and u.user_type='System User' and u.name not in ('Administrator','Guest')
		and (u.full_name like %(q)s or u.name like %(q)s or e.employee_name like %(q)s)
		order by u.full_name limit 20""",
		{"q": like}, as_dict=True,
	)
	return [{"user": r.name, "ten": r.full_name or r.name, "phong": r.department} for r in ra]


@frappe.whitelist()
def cap(user, phong, ca_nhanh=1):
	"""Cho `user` chấm công phòng `phong` (cả nhánh hoặc chỉ phòng này). Lặp lại thì cập nhật."""
	_gac()
	ca_nhanh = cint(ca_nhanh)
	if not frappe.db.get_value("User", user, "enabled"):
		frappe.throw(f"Tài khoản {user} không tồn tại hoặc đang bị khoá.")
	if not frappe.db.exists("Department", phong):
		frappe.throw(f"Không có phòng ban «{phong}».")
	# Chỉ dòng CÓ tác dụng cho chấm công; dòng áp riêng cho loại chứng từ khác thì để yên, thêm dòng mới.
	co = next((d for d in luat.dong_quyen(user) if d.for_value == phong), None)
	if co:
		frappe.db.set_value("User Permission", co.name, "hide_descendants", 0 if ca_nhanh else 1)
	else:
		frappe.get_doc({
			"doctype": "User Permission", "user": user, "allow": "Department", "for_value": phong,
			"apply_to_all_doctypes": 0, "applicable_for": "Attendance",
			"hide_descendants": 0 if ca_nhanh else 1,
		}).insert(ignore_permissions=True)
	frappe.clear_cache(user=user)
	_ghi_lich_su("User", user, f"Phân quyền chấm công: {'cấp' if not co else 'đổi'} «{phong}» "
	             f"({'cả nhánh' if ca_nhanh else 'chỉ phòng này'}) — bởi {_ten(frappe.session.user)}")
	return du_lieu()


@frappe.whitelist()
def go(name):
	"""Gỡ một dòng quyền phòng ban."""
	_gac()
	d = frappe.db.get_value("User Permission", name, ["user", "allow", "for_value"], as_dict=True)
	if not d or d.allow != "Department":
		frappe.throw("Không tìm thấy dòng quyền phòng ban này — có thể vừa có người gỡ. Tải lại màn.")
	frappe.delete_doc("User Permission", name, ignore_permissions=True)
	frappe.clear_cache(user=d.user)
	_ghi_lich_su("User", d.user, f"Phân quyền chấm công: gỡ «{d.for_value}» — bởi {_ten(frappe.session.user)}")
	return du_lieu()


@frappe.whitelist()
def doi_pham_vi(name, ca_nhanh):
	"""Đổi một dòng quyền giữa «cả nhánh» và «chỉ phòng này»."""
	_gac()
	d = frappe.db.get_value("User Permission", name, ["user", "allow", "for_value"], as_dict=True)
	if not d or d.allow != "Department":
		frappe.throw("Không tìm thấy dòng quyền phòng ban này — có thể vừa có người gỡ. Tải lại màn.")
	ca_nhanh = cint(ca_nhanh)
	frappe.db.set_value("User Permission", name, "hide_descendants", 0 if ca_nhanh else 1)
	frappe.clear_cache(user=d.user)
	_ghi_lich_su("User", d.user, f"Phân quyền chấm công: «{d.for_value}» → "
	             f"{'cả nhánh' if ca_nhanh else 'chỉ phòng này'} — bởi {_ten(frappe.session.user)}")
	return du_lieu()


def _kiem_chuyen(phong, cha_moi, cay):
	if phong not in cay:
		frappe.throw(f"Không có phòng ban «{phong}».")
	if not cay[phong]:
		frappe.throw("Không chuyển được phòng gốc của cây.")
	if cha_moi not in cay:
		frappe.throw(f"Không có phòng ban «{cha_moi}».")
	if cha_moi == phong or cha_moi in luat.con_chau(phong, cay):
		frappe.throw("Không chuyển một phòng vào chính nó hoặc vào tổ con của nó.")
	if not frappe.db.get_value("Department", cha_moi, "is_group"):
		frappe.throw(f"«{cha_moi}» không phải phòng nhóm nên không chứa được tổ con. "
		             "Tick «Là nhóm» (Is Group) cho phòng đó ở màn Phòng ban trước.")


def _truong_phong_facility(cay):
	"""Phạm vi trưởng phòng bên Tài sản (facility_management) — tính lại theo `cay`.
	Luật gốc: managed_departments() = phòng của người đó + phòng quản lý thêm, GỒM mọi tổ con."""
	try:
		from facility_management.api.dept import MANAGER_ROLES, _extra_departments
	except ImportError:
		return {}
	ra = {}
	for e in frappe.db.sql(
		"""select distinct e.name, e.user_id, e.department from tabEmployee e
		join `tabHas Role` r on r.parent=e.user_id and r.parenttype='User'
		where e.status='Active' and r.role in %(vai)s""",
		{"vai": tuple(MANAGER_ROLES)}, as_dict=True,
	):
		goc = ([e.department] if e.department else []) + list(_extra_departments(e.name) or [])
		pv = set()
		for g in goc:
			pv.add(g)
			pv.update(luat.con_chau(g, cay))
		ra[e.user_id] = pv
	return ra


@frappe.whitelist()
def anh_huong_chuyen(phong, cha_moi):
	"""Tính thử (không ghi gì) việc chuyển `phong` sang dưới `cha_moi`: ai chấm được thêm/mất,
	trưởng phòng nào bên Tài sản quản lý thêm/mất, bao nhiêu nhân viên đi theo."""
	_gac()
	cay = luat.cay_phong_ban()
	_kiem_chuyen(phong, cha_moi, cay)
	cay_moi = dict(cay)
	cay_moi[phong] = cha_moi
	nhanh = [phong] + luat.con_chau(phong, cay)
	si_so = dict(frappe.db.sql(
		"select department, count(*) from tabEmployee where status='Active' group by department"
	))

	cham_cong = []
	for user in frappe.get_all("User Permission", filters={"allow": "Department"}, pluck="user", distinct=True):
		if luat.toan_cong_ty(user):
			continue
		dong = luat.dong_quyen(user)
		truoc, sau = set(luat.pham_vi(user, cay, dong)), set(luat.pham_vi(user, cay_moi, dong))
		if truoc != sau:
			cham_cong.append({"user": user, "ten": _ten(user),
			                  "them": sorted(sau - truoc), "mat": sorted(truoc - sau)})

	truong_phong = []
	tp_truoc, tp_sau = _truong_phong_facility(cay), _truong_phong_facility(cay_moi)
	for user in sorted(set(tp_truoc) | set(tp_sau)):
		a, b = tp_truoc.get(user, set()), tp_sau.get(user, set())
		if a != b:
			truong_phong.append({"user": user, "ten": _ten(user), "them": sorted(b - a), "mat": sorted(a - b)})

	return {
		"phong": phong, "cha_cu": cay[phong], "cha_moi": cha_moi,
		"nhanh": nhanh, "so_nv": sum(si_so.get(p, 0) for p in nhanh),
		"cham_cong": cham_cong, "truong_phong": truong_phong,
	}


@frappe.whitelist()
def chuyen_nhanh(phong, cha_moi):
	"""Chuyển `phong` (cùng tổ con) sang dưới `cha_moi`. Màn luôn gọi anh_huong_chuyen trước."""
	_gac()
	cay = luat.cay_phong_ban()
	_kiem_chuyen(phong, cha_moi, cay)
	cu = cay[phong]
	doc = frappe.get_doc("Department", phong)
	doc.parent_department = cha_moi
	doc.save(ignore_permissions=True)
	frappe.clear_cache()
	_ghi_lich_su("Department", phong, f"Chuyển nhánh: «{cu}» → «{cha_moi}» — bởi {_ten(frappe.session.user)} "
	             "(màn Phân quyền chấm công)")
	return du_lieu()


@frappe.whitelist()
def bo_vai_toan_cong_ty(user, ho_so=None):
	"""Cho `user` chỉ chấm theo phòng: bỏ vai HR User / HR Manager.

	Có hồ sơ quyền thì ĐỔI sang hồ sơ `ho_so` (không chứa vai toàn công ty) — gỡ vai lẻ sẽ bị hồ
	sơ cấp lại ở lần áp tới. Không sửa hồ sơ dùng chung: người khác đang dùng nó.
	"""
	_gac()
	vai = luat.toan_cong_ty(user)
	if "System Manager" in vai:
		frappe.throw("Tài khoản này là quản trị hệ thống (System Manager) — luôn thấy cả công ty. "
		             "Gỡ vai quản trị ở màn Người dùng nếu thật sự cần.")
	if not vai:
		return du_lieu()
	doc = frappe.get_doc("User", user)
	ho_so_cu = _ho_so_cua(user)
	if ho_so_cu:
		hop_le = {p["name"] for p in _ho_so_khong_toan_cong_ty()}
		if ho_so not in hop_le:
			frappe.throw("Chọn một hồ sơ quyền KHÔNG có vai HR User / HR Manager.")
		if doc.meta.has_field("role_profiles"):
			doc.set("role_profiles", [{"role_profile": ho_so}])
		else:
			doc.role_profile_name = ho_so
		doc.save(ignore_permissions=True)
		viec = f"đổi hồ sơ quyền «{', '.join(ho_so_cu)}» → «{ho_so}»"
	else:
		doc.remove_roles(*[v for v in vai if v in VAI_GO_DUOC])
		viec = f"gỡ vai {', '.join(vai)}"
	frappe.clear_cache(user=user)
	_ghi_lich_su("User", user, f"Phân quyền chấm công: chỉ chấm theo phòng — {viec} — bởi {_ten(frappe.session.user)}")
	return du_lieu()
