const System = globalThis;

//==============================================================================
// 받기 응답이 성공인지 가르는 공용 함수. (불러오기마다 따로 가르지 않고 모두 이것을 쓴다)
// - 러스트 판 짝: src/platform/web.rs 의 is_response_success.
// - http, https 주소는 response.ok 그대로다. (404 같은 4xx, 5xx 와 status 0 은 실패)
// - http, https 가 아닌 주소(file:, capacitor: 같은 앱 스킴)는 HTTPURLResponse 가 아닌 응답을 줘서 몸을 받고도 status 0, ok false 가 된다.
//   그래서 status 0 이고 몸이 있으면 성공으로 친다. (three.js FileLoader 도 status 0 을 성공으로 본다)
//==============================================================================
/**
 * 주소의 스킴을 읽는다. (상대 주소는 지금 페이지 주소를 바탕으로 푼다)
 * @param { string } address 받은 주소.
 * @returns { string } 소문자 스킴. (콜론 뺀 것, 못 읽으면 빈 글)
 */
function readScheme(address) {
	try {
		const base = typeof System.location !== "undefined" ? System.location.href : undefined;
		return new System.URL(address, base).protocol.replace(":", "").toLowerCase();
	}
	catch (error) {
		return "";
	}
}

/**
 * 응답이 성공인지 본다.
 * @param { Response } response 받은 응답.
 * @param { string } address 요청한 주소. (응답에 주소가 있으면 그것을 먼저 본다)
 * @returns { boolean } 성공이면 참.
 */
export function isResponseSuccess(response, address) {
	if (response.ok) {
		return true;
	}
	if (response.status !== 0 || response.body === null || response.body === undefined) {
		return false;
	}
	const scheme = readScheme(response.url ? response.url : String(address));
	return scheme !== "" && scheme !== "http" && scheme !== "https";
}
