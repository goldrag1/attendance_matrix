"""Phạm vi chấm công theo nhánh + màn «Phân quyền chấm công».

Chạy trong Frappe đã init (site-probe / bench execute); mọi dữ liệu dựng trong giao dịch, rollback.
"""
import unittest

import frappe

from attendance_matrix.attendance_matrix import phan_quyen as pq
from attendance_matrix.attendance_matrix.patches.v2_1_0 import an_cap_duoi_quyen_cu
from attendance_matrix.attendance_matrix.utils.pham_vi import pham_vi

NV = "pqtest.nv@example.com"
HR = "pqtest.hr@example.com"


def _phong(ten, cha, nhom=0):
	company = frappe.db.get_single_value("Global Defaults", "default_company") or frappe.db.get_value("Company", {})
	d = frappe.get_doc({
		"doctype": "Department", "department_name": ten, "parent_department": cha,
		"is_group": nhom, "company": company,
	}).insert(ignore_permissions=True)
	return d.name


def _nguoi(email, vai=()):
	if not frappe.db.exists("User", email):
		u = frappe.get_doc({"doctype": "User", "email": email, "first_name": email.split("@")[0],
		                    "send_welcome_email": 0, "user_type": "System User"})
		u.flags.no_welcome_mail = True
		u.insert(ignore_permissions=True)
	if vai:
		frappe.get_doc("User", email).add_roles(*vai)
	return email


class TestPhamViTheoNhanh(unittest.TestCase):
	def setUp(self):
		frappe.set_user("Administrator")
		goc = frappe.db.get_value("Department", {"parent_department": ["in", ["", None]]}, "name")
		self.A = _phong("PQTEST A", goc, 1)
		self.A1 = _phong("PQTEST A1", self.A)
		self.A2 = _phong("PQTEST A2", self.A)
		self.B = _phong("PQTEST B", goc, 1)
		_nguoi(NV)
		_nguoi(HR, ["HR User"])

	def tearDown(self):
		frappe.set_user("Administrator")
		frappe.db.rollback()

	def _quyen(self, user, phong):
		return next(q for n in pq.du_lieu()["nguoi"] if n["user"] == user for q in n["quyen"] if q["phong"] == phong)

	def test_ca_nhanh_gom_to_con_chi_phong_nay_thi_khong(self):
		pq.cap(NV, self.A, 1)
		self.assertEqual(set(pham_vi(NV)), {self.A, self.A1, self.A2})
		pq.doi_pham_vi(self._quyen(NV, self.A)["name"], 0)
		self.assertEqual(pham_vi(NV), [self.A])

	def test_to_moi_tao_sau_tu_co_trong_nhanh(self):
		pq.cap(NV, self.A, 1)
		moi = _phong("PQTEST A3", self.A)
		self.assertIn(moi, pham_vi(NV))

	def test_quyen_cap_tu_man_chi_ap_cho_cham_cong(self):
		pq.cap(NV, self.A1, 1)
		d = frappe.db.get_value("User Permission", {"user": NV, "for_value": self.A1},
		                        ["apply_to_all_doctypes", "applicable_for"], as_dict=True)
		self.assertEqual((d.apply_to_all_doctypes, d.applicable_for), (0, "Attendance"),
		                 "cấp kiểu mọi-loại-chứng-từ sẽ thu hẹp hơn 25 màn khác của người này")

	def test_quyen_ap_rieng_cho_loai_khac_khong_tinh(self):
		frappe.get_doc({"doctype": "User Permission", "user": NV, "allow": "Department", "for_value": self.A,
		                "apply_to_all_doctypes": 0, "applicable_for": "Employee"}).insert(ignore_permissions=True)
		self.assertEqual(pham_vi(NV), [])

	def test_vai_toan_cong_ty_thang_moi_quyen_phong(self):
		pq.cap(HR, self.A1, 0)
		self.assertIsNone(pham_vi(HR))

	def test_khong_quyen_gi_thi_khong_cham_duoc_ai(self):
		self.assertEqual(pham_vi(NV), [])

	def test_bang_cong_doc_cung_luat(self):
		from attendance_matrix.attendance_matrix.page.attendance_matrix.attendance_matrix import get_permitted_departments
		pq.cap(NV, self.A, 1)
		frappe.set_user(NV)
		self.assertEqual(set(get_permitted_departments()), {self.A, self.A1, self.A2})

	def test_go_quyen(self):
		pq.cap(NV, self.A, 1)
		pq.go(self._quyen(NV, self.A)["name"])
		self.assertEqual(pham_vi(NV), [])

	def test_anh_huong_roi_chuyen_nhanh(self):
		pq.cap(NV, self.A, 1)
		a = pq.anh_huong_chuyen(self.A2, self.B)
		dong = next(x for x in a["cham_cong"] if x["user"] == NV)
		self.assertEqual((dong["them"], dong["mat"]), ([], [self.A2]))
		self.assertEqual(frappe.db.get_value("Department", self.A2, "parent_department"), self.A,
		                 "tính thử không được ghi gì")
		pq.chuyen_nhanh(self.A2, self.B)
		self.assertEqual(set(pham_vi(NV)), {self.A, self.A1})

	def test_khong_chuyen_vao_chinh_to_con(self):
		with self.assertRaises(frappe.ValidationError):
			pq.anh_huong_chuyen(self.A, self.A1)

	def test_ban_va_giu_nguyen_pham_vi_dong_cu(self):
		frappe.get_doc({"doctype": "User Permission", "user": NV, "allow": "Department", "for_value": self.A,
		                "apply_to_all_doctypes": 1}).insert(ignore_permissions=True)
		an_cap_duoi_quyen_cu.execute()
		self.assertEqual(pham_vi(NV), [self.A], "dòng cũ khớp đúng tên phòng phải giữ nguyên sau bản vá")

	def test_bo_vai_toan_cong_ty(self):
		pq.bo_vai_toan_cong_ty(HR)
		self.assertNotIn("HR User", frappe.get_roles(HR))

	def test_khong_go_quan_tri(self):
		_nguoi(NV, ["System Manager"])
		with self.assertRaises(frappe.ValidationError):
			pq.bo_vai_toan_cong_ty(NV)

	def test_nguoi_thuong_khong_mo_duoc_man(self):
		frappe.set_user(NV)
		with self.assertRaises(frappe.PermissionError):
			pq.du_lieu()
		with self.assertRaises(frappe.PermissionError):
			pq.cap(NV, self.A, 1)
