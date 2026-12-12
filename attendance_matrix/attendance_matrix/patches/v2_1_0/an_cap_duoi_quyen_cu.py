"""Từ v2.1.0 quyền chấm công theo phòng GỒM tổ con (utils/pham_vi.py). Trước đó chỉ khớp
đúng tên phòng — nên các dòng cũ trỏ vào một phòng có tổ con sẽ bỗng cho thấy thêm cả nhánh.
Đặt «Ẩn cấp dưới» cho đúng những dòng đó để không ai thấy rộng hơn hôm qua; muốn mở cả
nhánh thì bỏ tick trên màn Phân quyền chấm công.

Đo trên prod 12/12/2026: 7 dòng (2 trỏ «Tất Cả Bộ Phận» ⇒ nếu không đặt sẽ thành cả công ty).
"""
import frappe

from attendance_matrix.attendance_matrix.utils import pham_vi as luat


def execute():
	cay = luat.cay_phong_ban()
	doi = []
	for d in frappe.get_all(
		"User Permission",
		filters={"allow": "Department", "hide_descendants": 0},
		or_filters=[["apply_to_all_doctypes", "=", 1], ["applicable_for", "=", "Attendance"]],
		fields=["name", "user", "for_value"], limit_page_length=0,
	):
		if luat.con_chau(d.for_value, cay):
			frappe.db.set_value("User Permission", d.name, "hide_descendants", 1, update_modified=False)
			doi.append(f"{d.user} → {d.for_value}")
	if doi:
		print(f"an_cap_duoi_quyen_cu: {len(doi)} dòng đặt «Ẩn cấp dưới»: " + "; ".join(doi))
