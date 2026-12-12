// Màn «Phân quyền chấm công»: ai chấm công được cho phòng/tổ nào, sửa ngay trên cây phòng ban.
// Mọi phạm vi hiển thị do máy chủ tính (utils/pham_vi.py) — màn KHÔNG tự suy luật thừa hưởng,
// để màn và bảng công không bao giờ nói khác nhau.
const PQ = "attendance_matrix.attendance_matrix.phan_quyen.";

frappe.pages["phan-quyen-cham-cong"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: "Phân quyền chấm công", single_column: true });
	page.set_secondary_action("Mở bảng chấm công", () => frappe.set_route("attendance-matrix"));
	const host = $('<div class="pqcc"></div>').appendTo(page.main);
	$("<style>").text(CSS_PQCC).appendTo(host);
	const el = $('<div id="pqcc-app"></div>').appendTo(host)[0];
	frappe.require("/assets/attendance_matrix/js/libs/vue.global.js", () => khoi_dong(el));
};

function goi(method, args) {
	return new Promise((ok, loi) =>
		frappe.call({ method: PQ + method, args: args || {}, callback: (r) => ok(r.message), error: loi })
	);
}

function khoi_dong(el) {
	const { createApp, reactive, computed } = Vue;
	createApp({
		setup() {
			const s = reactive({
				d: null, dang_tai: true, tab: "phong", chon: null, nguoi_chon: null,
				mo: {}, loc: "", thong_bao: "",
				them: { q: "", goi_y: [], user: null, ten: "", ca_nhanh: 1, dang_luu: false },
				keo: null, anh_huong: null, dang_chuyen: false, cha_moi: "",
				bo_vai: null, ho_so_chon: "",
			});

			const phong_theo_ten = computed(() => Object.fromEntries((s.d?.phong || []).map((p) => [p.name, p])));
			const con = computed(() => {
				const m = {};
				(s.d?.phong || []).forEach((p) => (m[p.cha || ""] = m[p.cha || ""] || []).push(p.name));
				return m;
			});
			const nhom = computed(() => (s.d?.phong || []).filter((p) => p.nhom));

			// Ai chấm phòng `ten`: suy từ phạm vi máy chủ đã tính, không tự suy thừa hưởng.
			function nguoi_cham(ten) {
				const ra = [];
				for (const n of s.d?.nguoi || []) {
					if (!n.pham_vi || !n.pham_vi.includes(ten)) continue;
					const truc_tiep = n.quyen.find((q) => q.phong === ten);
					let nguon = null;
					if (!truc_tiep) {
						// Dòng quyền gần nhất phía trên mà cấp cả nhánh.
						let p = phong_theo_ten.value[ten]?.cha;
						while (p) {
							const q = n.quyen.find((x) => x.phong === p && x.ca_nhanh);
							if (q) { nguon = p; break; }
							p = phong_theo_ten.value[p]?.cha;
						}
					}
					ra.push({ n, truc_tiep, nguon });
				}
				return ra.sort((a, b) => (!!b.truc_tiep - !!a.truc_tiep) || a.n.ten.localeCompare(b.n.ten));
			}

			function duong_dan(ten) {
				const ra = [];
				let p = phong_theo_ten.value[ten];
				while (p) { ra.unshift(p.ten); p = phong_theo_ten.value[p.cha]; }
				return ra.join(" › ");
			}

			const dong_cay = computed(() => {
				const ra = [];
				const loc = s.loc.trim().toLowerCase();
				const khop = (ten) => {
					const p = phong_theo_ten.value[ten];
					if (!loc) return true;
					if (p.ten.toLowerCase().includes(loc)) return true;
					if (nguoi_cham(ten).some((x) => x.n.ten.toLowerCase().includes(loc))) return true;
					return (con.value[ten] || []).some(khop);
				};
				const di = (cha, sau) => {
					for (const ten of con.value[cha] || []) {
						if (!khop(ten)) continue;
						const p = phong_theo_ten.value[ten];
						const co_con = (con.value[ten] || []).length > 0;
						ra.push({ p, sau, co_con, cham: nguoi_cham(ten) });
						if (co_con && (s.mo[ten] !== false || loc)) di(ten, sau + 1);
					}
				};
				di("", 0);
				return ra;
			});

			const chua_ai_cham = computed(() =>
				(s.d?.phong || []).filter((p) => p.si_so > 0 && nguoi_cham(p.name).length === 0).length
			);

			const phong_chon = computed(() => (s.chon ? phong_theo_ten.value[s.chon] : null));
			const nguoi_xem = computed(() => (s.d?.nguoi || []).find((n) => n.user === s.nguoi_chon) || null);
			const toan_xem = computed(() => (s.d?.toan_cong_ty || []).find((n) => n.user === s.nguoi_chon) || null);

			async function tai(fn, args, bao) {
				try {
					s.d = await goi(fn, args);
					if (bao) bao_tin(bao);
				} catch (e) {
					/* frappe.call đã hiện hộp lỗi của máy chủ */
				} finally {
					s.dang_tai = false;
				}
			}
			function bao_tin(t) {
				s.thong_bao = t;
				frappe.show_alert({ message: t, indicator: "green" }, 4);
			}

			function chon_phong(ten) {
				s.chon = ten; s.tab = "phong"; s.cha_moi = "";
				s.them = { q: "", goi_y: [], user: null, ten: "", ca_nhanh: 1, dang_luu: false };
				// Điện thoại: phần chi tiết nằm dưới cây dài — đưa nó lên màn hình.
				if (window.innerWidth <= 820)
					Vue.nextTick(() => document.querySelector(".pqcc .pq-chi-tiet")?.scrollIntoView({ behavior: "smooth" }));
			}
			function chon_nguoi(user) { s.nguoi_chon = user; s.tab = "nguoi"; }

			let hen = null;
			function go_tim() {
				clearTimeout(hen);
				s.them.user = null;
				const q = s.them.q;
				if (q.trim().length < 2) { s.them.goi_y = []; return; }
				hen = setTimeout(async () => { s.them.goi_y = await goi("tim_nguoi", { q }); }, 150);
			}
			function chon_goi_y(g) { s.them.user = g.user; s.them.ten = g.ten; s.them.q = g.ten; s.them.goi_y = []; }

			async function cap() {
				if (!s.them.user || !s.chon) return;
				s.them.dang_luu = true;
				await tai("cap", { user: s.them.user, phong: s.chon, ca_nhanh: s.them.ca_nhanh },
					`Đã cho ${s.them.ten} chấm ${phong_theo_ten.value[s.chon].ten}${s.them.ca_nhanh ? " (cả nhánh)" : ""}`);
				s.them = { q: "", goi_y: [], user: null, ten: "", ca_nhanh: 1, dang_luu: false };
			}
			function go_quyen(n, q) {
				frappe.confirm(`Gỡ quyền chấm «${q.phong}» của ${n.ten}?`, () =>
					tai("go", { name: q.name }, `Đã gỡ «${q.phong}» của ${n.ten}`));
			}
			function doi(n, q) {
				tai("doi_pham_vi", { name: q.name, ca_nhanh: q.ca_nhanh ? 0 : 1 },
					`${n.ten}: «${q.phong}» → ${q.ca_nhanh ? "chỉ phòng này" : "cả nhánh"}`);
			}

			// ---- chuyển nhánh (kéo-thả trên máy tính, ô chọn trên điện thoại) ----
			function keo_bat_dau(ev, ten) { s.keo = ten; ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", ten); }
			function keo_qua(ev, p) { if (s.keo && p.nhom && p.name !== s.keo) ev.preventDefault(); }
			function tha(ev, p) { ev.preventDefault(); const ten = s.keo; s.keo = null; if (ten && p.nhom) xem_anh_huong(ten, p.name); }
			async function xem_anh_huong(ten, cha_moi) {
				if (!cha_moi || phong_theo_ten.value[ten]?.cha === cha_moi) return;
				try { s.anh_huong = await goi("anh_huong_chuyen", { phong: ten, cha_moi }); } catch (e) { /* hộp lỗi */ }
			}
			async function chuyen() {
				const a = s.anh_huong;
				s.dang_chuyen = true;
				await tai("chuyen_nhanh", { phong: a.phong, cha_moi: a.cha_moi },
					`Đã chuyển «${a.phong}» sang dưới «${a.cha_moi}»`);
				s.dang_chuyen = false; s.anh_huong = null; s.cha_moi = "";
			}

			// ---- người thấy cả công ty ----
			function mo_bo_vai(t) { s.bo_vai = t; s.ho_so_chon = ""; }
			async function bo_vai() {
				const t = s.bo_vai;
				await tai("bo_vai_toan_cong_ty", { user: t.user, ho_so: s.ho_so_chon || null },
					`${t.ten} giờ chỉ chấm theo phòng được cấp`);
				s.bo_vai = null;
			}

			tai("du_lieu");
			return {
				s, dong_cay, phong_chon, nguoi_cham, duong_dan, nguoi_xem, toan_xem, chua_ai_cham, nhom,
				phong_theo_ten, chon_phong, chon_nguoi, go_tim, chon_goi_y, cap, go_quyen, doi,
				keo_bat_dau, keo_qua, tha, xem_anh_huong, chuyen, mo_bo_vai, bo_vai,
			};
		},
		template: TEMPLATE_PQCC,
	}).mount(el);
}

const TEMPLATE_PQCC = `
<div v-if="s.dang_tai" class="pq-trong" role="status">Đang tải…</div>
<div v-else-if="s.d" class="pq">
  <p class="pq-gioi-thieu">Ai chấm công được cho phòng/tổ nào. Cấp <b>cả nhánh</b> là gồm mọi tổ con — tổ mới tạo sau cũng tự có.
    <span v-if="chua_ai_cham" class="pq-canh">{{ chua_ai_cham }} phòng/tổ có nhân viên mà chưa ai chấm theo phòng.</span></p>
  <div class="pq-tabs" role="tablist">
    <button role="tab" :aria-selected="s.tab==='phong'" :class="{on:s.tab==='phong'}" @click="s.tab='phong'">Theo phòng ban</button>
    <button role="tab" :aria-selected="s.tab==='nguoi'" :class="{on:s.tab==='nguoi'}" @click="s.tab='nguoi'">Theo người ({{ s.d.nguoi.length }})</button>
    <button role="tab" :aria-selected="s.tab==='toan'" :class="{on:s.tab==='toan'}" @click="s.tab='toan'"
      :aria-label="'Thấy cả công ty, ' + s.d.toan_cong_ty.length + ' người'">Thấy cả công ty ({{ s.d.toan_cong_ty.length }})</button>
  </div>
  <div class="sr-only" role="status" aria-live="polite">{{ s.thong_bao }}</div>

  <!-- TAB PHÒNG BAN -->
  <div v-show="s.tab==='phong'" class="pq-hai-cot">
    <div class="pq-cay-khung">
      <input class="form-control pq-loc" v-model="s.loc" placeholder="Lọc theo tên phòng hoặc tên người…" aria-label="Lọc cây phòng ban">
      <div class="pq-meo">Kéo một tổ thả vào phòng nhóm để chuyển nhánh (máy tính).</div>
      <ul class="pq-cay" role="tree" aria-label="Cây phòng ban">
        <li v-for="r in dong_cay" :key="r.p.name" role="treeitem"
          :aria-label="r.p.ten + ', ' + r.p.si_so + ' nhân viên, ' + r.cham.length + ' người chấm' + (s.chon===r.p.name ? ', đang chọn' : '')"
          :aria-selected="s.chon===r.p.name" :aria-expanded="r.co_con ? s.mo[r.p.name]!==false : null"
          :class="['pq-nut', {chon: s.chon===r.p.name, tha: s.keo && r.p.nhom && s.keo!==r.p.name, tat: r.p.tat}]"
          :style="{paddingLeft: (8 + r.sau*18) + 'px'}"
          :draggable="!!r.p.cha" @dragstart="keo_bat_dau($event, r.p.name)" @dragend="s.keo=null"
          @dragover="keo_qua($event, r.p)" @drop="tha($event, r.p)" @click="chon_phong(r.p.name)">
          <button v-if="r.co_con" class="pq-mui" :aria-label="(s.mo[r.p.name]===false ? 'Mở ' : 'Thu ') + r.p.ten"
            @click.stop="s.mo[r.p.name] = s.mo[r.p.name]===false">{{ s.mo[r.p.name]===false ? '▸' : '▾' }}</button>
          <span v-else class="pq-mui-trong"></span>
          <span class="pq-ten">{{ r.p.ten }}</span>
          <span class="pq-si-so" :title="r.p.si_so + ' nhân viên đang làm'">{{ r.p.si_so }}</span>
          <span class="pq-the-hang">
            <span v-for="x in r.cham.slice(0,4)" :key="x.n.user"
              :class="['pq-the', x.truc_tiep ? 'truc-tiep' : 'ke-thua']"
              :title="x.truc_tiep ? (x.truc_tiep.ca_nhanh ? 'Cấp cả nhánh' : 'Chỉ phòng này') : 'Theo nhánh ' + x.nguon">
              {{ x.n.ten }}<span v-if="x.truc_tiep && x.truc_tiep.ca_nhanh && r.co_con"> ⤵</span></span>
            <span v-if="r.cham.length>4" class="pq-the ke-thua">+{{ r.cham.length-4 }}</span>
            <span v-if="!r.cham.length && r.p.si_so" class="pq-the trong">chưa ai chấm</span>
          </span>
        </li>
      </ul>
    </div>

    <div class="pq-chi-tiet" v-if="phong_chon" aria-label="Chi tiết phòng đang chọn">
      <div class="pq-duong">{{ duong_dan(phong_chon.name) }}</div>
      <h4>{{ phong_chon.ten }} <small>· {{ phong_chon.si_so }} nhân viên</small></h4>

      <h5>Người chấm công</h5>
      <div v-if="!nguoi_cham(phong_chon.name).length" class="pq-nhat">Chưa ai được cấp theo phòng. Người có vai HR User / HR Manager vẫn chấm được (tab «Thấy cả công ty»).</div>
      <div v-for="x in nguoi_cham(phong_chon.name)" :key="x.n.user" class="pq-dong-nguoi"
        :aria-label="x.n.ten + (x.truc_tiep ? (x.truc_tiep.ca_nhanh ? ', cấp cả nhánh' : ', chỉ phòng này') : ', theo nhánh ' + x.nguon)">
        <a class="pq-ten-nguoi" @click="chon_nguoi(x.n.user)">{{ x.n.ten }}</a>
        <span v-if="!x.n.bat" class="pq-nhan xam">đã khoá</span>
        <span v-if="x.n.vai_toan_cong_ty.length" class="pq-nhan do">thấy cả công ty</span>
        <template v-if="x.truc_tiep">
          <span v-if="x.truc_tiep.moi_man" class="pq-nhan xam" title="Dòng quyền này áp cho mọi màn có ô Phòng ban, không riêng chấm công">mọi màn</span>
          <div class="pq-nut-nho">
            <button class="btn btn-xs" :class="x.truc_tiep.ca_nhanh ? 'btn-primary' : 'btn-default'"
              :aria-pressed="!!x.truc_tiep.ca_nhanh" :aria-label="x.n.ten + ': cả nhánh'"
              @click="!x.truc_tiep.ca_nhanh && doi(x.n, x.truc_tiep)">Cả nhánh</button>
            <button class="btn btn-xs" :class="!x.truc_tiep.ca_nhanh ? 'btn-primary' : 'btn-default'"
              :aria-pressed="!x.truc_tiep.ca_nhanh" :aria-label="x.n.ten + ': chỉ phòng này'"
              @click="x.truc_tiep.ca_nhanh && doi(x.n, x.truc_tiep)">Chỉ phòng này</button>
            <button class="btn btn-xs btn-default pq-go" :aria-label="'Gỡ quyền của ' + x.n.ten" @click="go_quyen(x.n, x.truc_tiep)">Gỡ</button>
          </div>
        </template>
        <span v-else class="pq-nhat">theo nhánh <a @click="chon_phong(x.nguon)">{{ phong_theo_ten[x.nguon]?.ten }}</a></span>
      </div>

      <div class="pq-nhat" style="margin-top:6px">Ngoài ra <a @click="s.tab='toan'">{{ s.d.toan_cong_ty.length }} người</a> thấy và chấm cả công ty vì vai HR User / HR Manager / System Manager.</div>
      <div class="pq-them">
        <h5>+ Thêm người chấm</h5>
        <input class="form-control" v-model="s.them.q" @input="go_tim" placeholder="Gõ tên hoặc email…" aria-label="Tìm người để thêm">
        <ul v-if="s.them.goi_y.length" class="pq-goi-y" role="listbox" aria-label="Gợi ý người">
          <li v-for="g in s.them.goi_y" :key="g.user" role="option" :aria-label="g.ten + (g.phong ? ', ' + g.phong : '')" @click="chon_goi_y(g)">
            <b>{{ g.ten }}</b> <small>{{ g.phong || g.user }}</small></li>
        </ul>
        <div class="pq-lua-chon" role="radiogroup" aria-label="Phạm vi">
          <label><input type="radio" :value="1" v-model="s.them.ca_nhanh"> Cả nhánh <small>(gồm {{ (s.d.phong.filter(p=>p.cha===phong_chon.name)).length ? 'mọi tổ con' : 'tổ con nếu sau này có' }})</small></label>
          <label><input type="radio" :value="0" v-model="s.them.ca_nhanh"> Chỉ phòng này</label>
        </div>
        <button class="btn btn-primary btn-sm" :disabled="!s.them.user || s.them.dang_luu" @click="cap">
          {{ s.them.user ? 'Cho ' + s.them.ten + ' chấm' : 'Chọn một người' }}</button>
      </div>

      <div class="pq-them" v-if="phong_chon.cha">
        <h5>Chuyển sang nhánh khác</h5>
        <div class="pq-hang">
          <select class="form-control" v-model="s.cha_moi" aria-label="Chọn nhánh mới">
            <option value="">— Chọn phòng nhóm —</option>
            <option v-for="g in nhom" :key="g.name" :value="g.name" :disabled="g.name===phong_chon.cha || g.name===phong_chon.name">{{ duong_dan(g.name) }}</option>
          </select>
          <button class="btn btn-default btn-sm" :disabled="!s.cha_moi" @click="xem_anh_huong(phong_chon.name, s.cha_moi)">Xem ảnh hưởng</button>
        </div>
      </div>
    </div>
    <div class="pq-chi-tiet pq-nhat" v-else>Chọn một phòng/tổ bên trái để xem và sửa người chấm.</div>
  </div>

  <!-- TAB THEO NGƯỜI -->
  <div v-show="s.tab==='nguoi'" class="pq-hai-cot">
    <div class="pq-cay-khung">
      <ul class="pq-ds" aria-label="Người được cấp theo phòng">
        <li v-for="n in s.d.nguoi" :key="n.user" :class="{chon: s.nguoi_chon===n.user}" @click="s.nguoi_chon=n.user"
          :aria-label="n.ten + ', ' + (n.so_nv===null ? 'thấy cả công ty' : 'chấm ' + n.so_nv + ' nhân viên')">
          <b>{{ n.ten }}</b>
          <span v-if="n.so_nv===null" class="pq-nhan do">cả công ty</span>
          <small v-else>{{ n.so_nv }} người · {{ n.pham_vi.length }} phòng</small>
        </li>
      </ul>
    </div>
    <div class="pq-chi-tiet" v-if="nguoi_xem">
      <h4>{{ nguoi_xem.ten }} <small>{{ nguoi_xem.user }}</small></h4>
      <div v-if="nguoi_xem.vai_toan_cong_ty.length" class="pq-bao-do">
        Đang thấy và chấm <b>CẢ CÔNG TY</b> vì có vai {{ nguoi_xem.vai_toan_cong_ty.join(', ') }} — các quyền phòng dưới đây chưa có tác dụng.
        <button class="btn btn-xs btn-danger" @click="mo_bo_vai(s.d.toan_cong_ty.find(t=>t.user===nguoi_xem.user))"
          v-if="!nguoi_xem.vai_toan_cong_ty.includes('System Manager')">Chỉ cho chấm theo phòng</button>
      </div>
      <div v-else class="pq-so-lon" role="status">Chấm được <b>{{ nguoi_xem.so_nv }}</b> nhân viên ở <b>{{ nguoi_xem.pham_vi.length }}</b> phòng/tổ</div>
      <h5>Quyền đã cấp</h5>
      <div v-for="q in nguoi_xem.quyen" :key="q.name" class="pq-dong-nguoi" :aria-label="q.phong + (q.ca_nhanh ? ', cả nhánh' : ', chỉ phòng này')">
        <a class="pq-ten-nguoi" @click="chon_phong(q.phong)">{{ phong_theo_ten[q.phong]?.ten || q.phong }}</a>
        <span v-if="q.hong" class="pq-nhan do">phòng không còn</span>
        <span v-if="q.moi_man" class="pq-nhan xam">mọi màn</span>
        <div class="pq-nut-nho">
          <button class="btn btn-xs" :class="q.ca_nhanh ? 'btn-primary' : 'btn-default'" :aria-pressed="!!q.ca_nhanh" @click="!q.ca_nhanh && doi(nguoi_xem, q)">Cả nhánh</button>
          <button class="btn btn-xs" :class="!q.ca_nhanh ? 'btn-primary' : 'btn-default'" :aria-pressed="!q.ca_nhanh" @click="q.ca_nhanh && doi(nguoi_xem, q)">Chỉ phòng này</button>
          <button class="btn btn-xs btn-default pq-go" :aria-label="'Gỡ ' + q.phong" @click="go_quyen(nguoi_xem, q)">Gỡ</button>
        </div>
      </div>
      <template v-if="nguoi_xem.pham_vi">
        <h5>Phòng/tổ chấm được</h5>
        <div class="pq-the-hang">
          <span v-for="p in nguoi_xem.pham_vi" :key="p" class="pq-the truc-tiep" @click="chon_phong(p)">{{ phong_theo_ten[p]?.ten || p }} · {{ phong_theo_ten[p]?.si_so || 0 }}</span>
        </div>
      </template>
    </div>
    <div class="pq-chi-tiet" v-else-if="toan_xem">
      <h4>{{ toan_xem.ten }}</h4>
      <div class="pq-bao-do">Đang thấy và chấm CẢ CÔNG TY vì vai {{ toan_xem.vai.join(', ') }}. Chưa có quyền theo phòng nào.</div>
    </div>
    <div class="pq-chi-tiet pq-nhat" v-else>Chọn một người để xem họ chấm được ai.</div>
  </div>

  <!-- TAB THẤY CẢ CÔNG TY -->
  <div v-show="s.tab==='toan'">
    <p class="pq-nhat">Những người dưới đây thấy và chấm công TOÀN công ty vì có vai HR User / HR Manager / System Manager — quyền theo phòng của họ bị bỏ qua.
      Muốn ai chỉ chấm phòng mình: bấm «Chỉ cho chấm theo phòng», rồi cấp phòng cho họ ở tab «Theo phòng ban».</p>
    <table class="table table-sm pq-bang">
      <thead><tr><th>Người</th><th>Vai</th><th>Hồ sơ quyền</th><th></th></tr></thead>
      <tbody>
        <tr v-for="t in s.d.toan_cong_ty" :key="t.user" :aria-label="t.ten + ', vai ' + t.vai.join(', ')">
          <td><b>{{ t.ten }}</b><br><small>{{ t.user }}</small></td>
          <td>{{ t.vai.join(', ') }}</td>
          <td>{{ t.ho_so.join(', ') || '—' }}</td>
          <td>
            <span v-if="t.quan_tri" class="pq-nhan xam">quản trị hệ thống</span>
            <button v-else class="btn btn-xs btn-default" @click="mo_bo_vai(t)">Chỉ cho chấm theo phòng</button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>

  <!-- HỘP: ẢNH HƯỞNG CHUYỂN NHÁNH -->
  <div v-if="s.anh_huong" class="pq-phu" role="dialog" aria-modal="true" aria-label="Ảnh hưởng của việc chuyển nhánh" @click.self="s.anh_huong=null">
    <div class="pq-hop">
      <h4>Chuyển «{{ phong_theo_ten[s.anh_huong.phong]?.ten }}»</h4>
      <p>Từ <b>{{ phong_theo_ten[s.anh_huong.cha_cu]?.ten }}</b> sang dưới <b>{{ phong_theo_ten[s.anh_huong.cha_moi]?.ten }}</b>
        — {{ s.anh_huong.nhanh.length }} phòng/tổ, {{ s.anh_huong.so_nv }} nhân viên đi theo.</p>
      <h5>Chấm công</h5>
      <div v-if="!s.anh_huong.cham_cong.length" class="pq-nhat">Không ai chấm được thêm hay mất ai.</div>
      <table v-else class="table table-sm pq-bang"><thead><tr><th>Người</th><th>Chấm được thêm</th><th>Mất</th></tr></thead>
        <tbody><tr v-for="x in s.anh_huong.cham_cong" :key="x.user"><td>{{ x.ten }}</td>
          <td class="xanh">{{ x.them.map(p=>phong_theo_ten[p]?.ten||p).join(', ') || '—' }}</td>
          <td class="do">{{ x.mat.map(p=>phong_theo_ten[p]?.ten||p).join(', ') || '—' }}</td></tr></tbody></table>
      <h5>Trưởng phòng (tài sản, duyệt theo phòng)</h5>
      <div v-if="!s.anh_huong.truong_phong.length" class="pq-nhat">Không trưởng phòng nào quản lý thêm hay mất tổ nào.</div>
      <table v-else class="table table-sm pq-bang"><thead><tr><th>Người</th><th>Quản lý thêm</th><th>Mất</th></tr></thead>
        <tbody><tr v-for="x in s.anh_huong.truong_phong" :key="x.user"><td>{{ x.ten }}</td>
          <td class="xanh">{{ x.them.map(p=>phong_theo_ten[p]?.ten||p).join(', ') || '—' }}</td>
          <td class="do">{{ x.mat.map(p=>phong_theo_ten[p]?.ten||p).join(', ') || '—' }}</td></tr></tbody></table>
      <p class="pq-nhat">Báo cáo theo phòng ban cũng sẽ gộp tổ này vào nhánh mới.</p>
      <div class="pq-hang-nut">
        <button class="btn btn-default" @click="s.anh_huong=null">Huỷ</button>
        <button class="btn btn-primary" :disabled="s.dang_chuyen" @click="chuyen">Chuyển</button>
      </div>
    </div>
  </div>

  <!-- HỘP: BỎ VAI TOÀN CÔNG TY -->
  <div v-if="s.bo_vai" class="pq-phu" role="dialog" aria-modal="true" aria-label="Chỉ cho chấm theo phòng" @click.self="s.bo_vai=null">
    <div class="pq-hop">
      <h4>{{ s.bo_vai.ten }} chỉ chấm theo phòng</h4>
      <p>Bỏ vai <b>{{ s.bo_vai.vai.join(', ') }}</b>. Sau đó người này chỉ thấy và chấm các phòng được cấp ở tab «Theo phòng ban»
        <b v-if="!(s.d.nguoi.find(n=>n.user===s.bo_vai.user))">— hiện CHƯA được cấp phòng nào, nên sẽ không chấm được ai cho tới khi cấp.</b></p>
      <template v-if="s.bo_vai.ho_so.length">
        <p>Vai này đến từ hồ sơ quyền <b>{{ s.bo_vai.ho_so.join(', ') }}</b> (người khác cũng dùng, nên không sửa hồ sơ đó). Chuyển người này sang hồ sơ:</p>
        <select class="form-control" v-model="s.ho_so_chon" aria-label="Hồ sơ quyền mới">
          <option value="">— Chọn hồ sơ không có vai toàn công ty —</option>
          <option v-for="h in s.d.ho_so_theo_phong" :key="h.name" :value="h.name">{{ h.name }} ({{ h.roles.join(', ') }})</option>
        </select>
      </template>
      <p v-else class="pq-nhat">Người này không dùng hồ sơ quyền — sẽ gỡ thẳng vai {{ s.bo_vai.vai.join(', ') }}.</p>
      <div class="pq-hang-nut">
        <button class="btn btn-default" @click="s.bo_vai=null">Huỷ</button>
        <button class="btn btn-danger" :disabled="s.bo_vai.ho_so.length && !s.ho_so_chon" @click="bo_vai">Xác nhận</button>
      </div>
    </div>
  </div>
</div>`;

const CSS_PQCC = `
.pqcc .pq{padding:8px 0}
.pqcc .pq-gioi-thieu{color:var(--text-muted);margin-bottom:10px}
.pqcc .pq-canh{display:inline-block;margin-left:6px;color:var(--orange-600,#c05621);font-weight:500}
.pqcc .pq-tabs{display:flex;gap:4px;border-bottom:1px solid var(--border-color);margin-bottom:12px;flex-wrap:wrap}
.pqcc .pq-tabs button{border:0;background:none;padding:8px 12px;color:var(--text-muted);border-bottom:2px solid transparent}
.pqcc .pq-tabs button.on{color:var(--text-color);border-bottom-color:var(--primary);font-weight:600}
.pqcc .pq-hai-cot{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:16px;align-items:start}
@media (max-width:820px){.pqcc .pq-hai-cot{grid-template-columns:1fr}}
.pqcc .pq-cay-khung,.pqcc .pq-chi-tiet{background:var(--card-bg);border:1px solid var(--border-color);border-radius:8px;padding:10px}
.pqcc .pq-chi-tiet{position:sticky;top:70px}
.pqcc .pq-loc{margin-bottom:6px}
.pqcc .pq-meo{font-size:11px;color:var(--text-muted);margin-bottom:6px}
@media (max-width:820px){.pqcc .pq-meo{display:none}.pqcc .pq-chi-tiet{position:static}}
.pqcc .pq-cay,.pqcc .pq-ds,.pqcc .pq-goi-y{list-style:none;margin:0;padding:0}
.pqcc .pq-nut{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 8px;border-radius:6px;cursor:pointer;min-height:36px}
.pqcc .pq-nut:hover{background:var(--subtle-fg)}
.pqcc .pq-nut.chon{background:var(--control-bg);outline:1px solid var(--primary)}
.pqcc .pq-nut.tha{outline:1px dashed var(--primary)}
.pqcc .pq-nut.tat .pq-ten{text-decoration:line-through;color:var(--text-muted)}
.pqcc .pq-mui,.pqcc .pq-mui-trong{width:20px;flex:0 0 20px;border:0;background:none;padding:0;color:var(--text-muted)}
.pqcc .pq-ten{font-weight:500}
.pqcc .pq-si-so{font-size:11px;background:var(--control-bg);border-radius:10px;padding:0 7px;color:var(--text-muted)}
.pqcc .pq-the-hang{display:flex;gap:4px;flex-wrap:wrap;margin-left:auto}
.pqcc .pq-chi-tiet .pq-the-hang{margin-left:0}
.pqcc .pq-the{font-size:11px;border-radius:10px;padding:1px 8px;white-space:nowrap;cursor:pointer}
.pqcc .pq-the.truc-tiep{background:var(--blue-100,#dbeafe);color:var(--blue-800,#1e40af)}
.pqcc .pq-the.ke-thua{border:1px solid var(--border-color);color:var(--text-muted)}
.pqcc .pq-the.trong{background:var(--orange-100,#ffedd5);color:var(--orange-800,#9a3412)}
.pqcc .pq-duong{font-size:11px;color:var(--text-muted)}
.pqcc h4{margin:4px 0 10px}.pqcc h5{margin:14px 0 6px;font-size:13px;font-weight:600}
.pqcc .pq-dong-nguoi{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 0;border-bottom:1px solid var(--border-color)}
.pqcc .pq-ten-nguoi{font-weight:500;cursor:pointer}
.pqcc .pq-nut-nho{margin-left:auto;display:flex;gap:4px}
.pqcc .pq-nut-nho .btn{min-height:28px}
.pqcc .pq-nhan{font-size:10px;border-radius:4px;padding:1px 5px}
.pqcc .pq-nhan.do{background:var(--red-100,#fee2e2);color:var(--red-700,#b91c1c)}
.pqcc .pq-nhan.xam{background:var(--control-bg);color:var(--text-muted)}
.pqcc .pq-nhat{color:var(--text-muted);font-size:12px}
.pqcc .pq-them{margin-top:14px;padding-top:6px;border-top:1px dashed var(--border-color)}
.pqcc .pq-goi-y{border:1px solid var(--border-color);border-radius:6px;margin-top:4px;max-height:220px;overflow:auto}
.pqcc .pq-goi-y li{padding:6px 8px;cursor:pointer}.pqcc .pq-goi-y li:hover{background:var(--subtle-fg)}
.pqcc .pq-lua-chon{display:flex;gap:14px;flex-wrap:wrap;margin:8px 0}
.pqcc .pq-lua-chon label{font-weight:normal;margin:0}
.pqcc .pq-hang{display:flex;gap:6px}.pqcc .pq-hang select{flex:1;min-width:0}
.pqcc .pq-ds li{padding:8px;border-radius:6px;cursor:pointer;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pqcc .pq-ds li.chon{background:var(--control-bg);outline:1px solid var(--primary)}
.pqcc .pq-ds li small{margin-left:auto;color:var(--text-muted)}
.pqcc .pq-bao-do{background:var(--red-50,#fef2f2);color:var(--red-700,#b91c1c);border-radius:6px;padding:8px;margin-bottom:8px}
.pqcc .pq-bao-do .btn{margin-top:6px}
.pqcc .pq-so-lon{font-size:14px;margin-bottom:6px}
.pqcc .pq-bang td.xanh{color:var(--green-700,#15803d)}.pqcc .pq-bang td.do{color:var(--red-700,#b91c1c)}
.pqcc .pq-phu{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:1050;display:flex;align-items:center;justify-content:center;padding:16px}
.pqcc .pq-hop{background:var(--card-bg);border-radius:10px;padding:16px;max-width:640px;width:100%;max-height:85vh;overflow:auto}
.pqcc .pq-hang-nut{display:flex;justify-content:flex-end;gap:8px;margin-top:12px}
.pqcc .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}
.pqcc .pq-trong{padding:40px;text-align:center;color:var(--text-muted)}
`;
