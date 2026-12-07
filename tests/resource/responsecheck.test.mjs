//==============================================================================
// 받기 응답 판정 시험. (node tests/resource/responsecheck.test.mjs)
// - 러스트 판 짝: src/platform/web.rs 의 is_response_success 시험. (같은 기대값)
//==============================================================================
import { isResponseSuccess } from "../../src/resource/responsecheck.js";
import { check, finish } from "../testcheck.mjs";

const body = {};
const caseList = [
	// [이름, 응답, 주소, 기대]
	["http 200", { ok: true, status: 200, body, url: "" }, "http://a.com/x.png", true],
	["http 404 는 실패", { ok: false, status: 404, body, url: "" }, "http://a.com/x.png", false],
	["https 500 은 실패", { ok: false, status: 500, body, url: "https://a.com/x" }, "https://a.com/x", false],
	["http 의 0 은 몸이 있어도 실패", { ok: false, status: 0, body, url: "" }, "http://a.com/x.png", false],
	["https 의 0 은 실패 (응답 주소)", { ok: false, status: 0, body, url: "https://a.com/x" }, "x", false],
	["앱 스킴 0 과 몸 있음은 성공", { ok: false, status: 0, body, url: "" }, "capacitor://localhost/a.mp3", true],
	["file 0 과 몸 있음은 성공", { ok: false, status: 0, body, url: "file:///a/b.png" }, "b.png", true],
	["앱 스킴 0 과 몸 없음은 실패", { ok: false, status: 0, body: null, url: "" }, "capacitor://localhost/a.mp3", false],
	["앱 스킴 404 는 실패", { ok: false, status: 404, body, url: "" }, "capacitor://localhost/a.mp3", false],
	["주소를 못 읽으면 실패", { ok: false, status: 0, body, url: "" }, "::::", false],
];
for (const [name, response, address, expected] of caseList) {
	check(isResponseSuccess(response, address) === expected, name);
}
finish("responsecheck");
