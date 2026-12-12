"""Phạm vi chấm công của một người — MỘT luật cho bảng công desk, app điện thoại và màn
«Phân quyền chấm công».

Từ 12/12/2026 quyền phòng ban đọc THEO NHÁNH, đúng như Frappe đọc User Permission ở mọi màn
khác: cấp một phòng là gồm mọi tổ con, trừ khi dòng quyền tick «Ẩn cấp dưới»
(`hide_descendants`). Trước đó chỉ khớp đúng tên phòng nên người chấm cả Nhà máy tuyển phải
được cấp 8 dòng, và tổ mới tạo không ai chấm được cho tới khi có người nhớ cấp thêm.

Dòng quyền được tính khi áp cho mọi loại chứng từ, hoặc riêng cho Chấm công (`Attendance`) —
màn phân quyền cấp kiểu thứ hai để không vô tình thu hẹp các màn khác của người đó.
"""

import frappe

from attendance_matrix.attendance_matrix.utils import quyen


def cay_phong_ban():
	"""{tên phòng: phòng cha} của mọi phòng ban (kể cả phòng đã tắt)."""
	return {
		d.name: d.parent_department or None
		for d in frappe.get_all("Department", fields=["name", "parent_department"], limit_page_length=0)
	}


def con_chau(goc, cay):
	"""Mọi phòng nằm dưới `goc` trong `cay` (không gồm chính nó)."""
	con = {}
	for ten, cha in cay.items():
		con.setdefault(cha, []).append(ten)
	ra, hang = [], list(con.get(goc, []))
	while hang:
		x = hang.pop()
		if x in ra or x == goc:
			continue
		ra.append(x)
		hang.extend(con.get(x, []))
	return ra


def dong_quyen(user):
	"""Các dòng User Permission (Department) có tác dụng cho chấm công của `user`."""
	return frappe.get_all(
		"User Permission",
		filters={"user": user, "allow": "Department"},
		or_filters=[["apply_to_all_doctypes", "=", 1], ["applicable_for", "=", "Attendance"]],
		fields=["name", "for_value", "hide_descendants", "apply_to_all_doctypes", "applicable_for"],
		order_by="for_value",
	)


def toan_cong_ty(user):
	"""Vai toàn công ty mà `user` đang có (rỗng = không có)."""
	return [r for r in frappe.get_roles(user) if r in quyen.VAI_TOAN_CONG_TY]


def pham_vi(user, cay=None, dong=None):
	"""None = toàn công ty · [phòng…] = đúng các phòng này · [] = không chấm được ai.

	`cay` / `dong` cho phép tính thử với cây hoặc bộ quyền giả định (bảng ảnh hưởng khi
	chuyển nhánh) bằng CHÍNH luật này, không có bản sao thứ hai.
	"""
	if toan_cong_ty(user):
		return None
	if dong is None:
		dong = dong_quyen(user)
	if not dong:
		return []
	if cay is None:
		cay = cay_phong_ban()
	ra = set()
	for d in dong:
		ra.add(d["for_value"])
		if not d.get("hide_descendants"):
			ra.update(con_chau(d["for_value"], cay))
	return sorted(ra)
