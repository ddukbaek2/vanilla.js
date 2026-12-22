//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "./object.js";
import { Color } from "./color.js";


//==============================================================================
// 선형 그러데이션. (각도와 색 멈춤, 러스트 판 base/lineargradient.rs 의 LinearGradient)
// - 각도는 CSS linear-gradient 와 같다. 0 은 아래에서 위로, 90 은 왼쪽에서 오른쪽으로, 180 은 위에서 아래로(처음 값), 270 은 오른쪽에서 왼쪽으로. (도)
// - 그러데이션 선은 칠하는 사각형의 가운데를 지나고, 길이는 CSS 처럼 네 귀퉁이가 0 과 1 에 닿는 길이다. (|폭 x sin| + |높이 x cos|)
// - 색 멈춤은 0 ~ 1 의 자리와 색이다. 자리 차례로 두고, 같은 자리는 넣은 차례다. (Canvas2D addColorStop)
//   같은 자리에 둘을 두면 그 자리에서 색이 끊어진다.
// - 멈춤 사이는 알파를 곱하지 않은 RGBA 로 곧게 섞고(Canvas2D 명세), 첫 멈춤 앞과 끝 멈춤 뒤는 그 색 그대로다. 멈춤이 없으면 투명이다.
//==============================================================================
/**
 * @example <caption>위에서 아래로 두 색, 왼쪽에서 오른쪽으로 세 색</caption>
 * import { LinearGradient } from "./build/vanilla.js";
 *
 * const topToBottom = LinearGradient.create("#3366ff", "#99ccff");
 * console.log(topToBottom.getAngle(), topToBottom.getColorStopCount());
 * const leftToRight = new LinearGradient();
 * leftToRight.setAngle(90);
 * leftToRight.addColorStop(0, "#ff0000");
 * leftToRight.addColorStop(0.5, "#ffff00");
 * leftToRight.addColorStop(1, "#00ff00");
 * console.log(leftToRight.getColorAt(0.25).toHEXString());
 */
export class LinearGradient extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #angle; // 각도. (도, CSS linear-gradient 와 같다)
	/** @private @type { { offset: number, color: Color }[] } */ #colorStopList; // 색 멈춤 목록. (자리 차례, 같은 자리는 넣은 차례)

	//==============================================================================
	// 생성. (위에서 아래로, 색 멈춤 없음)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.#angle = 180;
		this.#colorStopList = [];
	}

	//==============================================================================
	// 두 색 그러데이션 생성. (시작 색은 자리 0, 끝 색은 자리 1, 코코스 LayerGradient 의 시작 색과 끝 색)
	//==============================================================================
	/**
	 * @param { Color | string } startColor 시작 색. (Color 나 "#rrggbb(aa)", "rgb(a)(...)" 글)
	 * @param { Color | string } endColor 끝 색.
	 * @param { number } angle 각도. (도, 기본 180 은 위에서 아래로)
	 * @returns { LinearGradient } 새 그러데이션.
	 * @example <caption>왼쪽에서 오른쪽으로 빨강에서 파랑</caption>
	 * import { LinearGradient } from "./build/vanilla.js";
	 *
	 * const linearGradient = LinearGradient.create("#ff0000", "#0000ff", 90);
	 * console.log(linearGradient.getColorAt(0.5).toRGBAString());
	 */
	static create(startColor, endColor, angle = 180) {
		const linearGradient = new LinearGradient();
		linearGradient.setAngle(angle);
		linearGradient.addColorStop(0, startColor);
		linearGradient.addColorStop(1, endColor);
		return linearGradient;
	}

	//==============================================================================
	// 각도 설정.
	//==============================================================================
	/**
	 * @param { number } angle 각도. (도, 0 은 아래에서 위로, 90 은 왼쪽에서 오른쪽으로, 180 은 위에서 아래로, 수가 아니면 무시한다)
	 */
	setAngle(angle) {
		if (typeof angle !== "number" || !System.Number.isFinite(angle)) {
			return;
		}
		this.#angle = angle;
	}

	//==============================================================================
	// 각도 반환.
	//==============================================================================
	/**
	 * @returns { number } 각도. (도, 처음 180)
	 */
	getAngle() {
		return this.#angle;
	}

	//==============================================================================
	// 색 멈춤 더하기. (Canvas2D CanvasGradient.addColorStop)
	//==============================================================================
	/**
	 * @param { number } offset 자리. (0 ~ 1, 밖이면 0 이나 1 로 자르고, 수가 아니면 더하지 않는다)
	 * @param { Color | string } color 색. (Color 나 색 글, null 이나 undefined 면 투명, 그 밖의 값은 더하지 않는다)
	 * @example <caption>가운데에서 끊어지는 두 색</caption>
	 * import { LinearGradient } from "./build/vanilla.js";
	 *
	 * const linearGradient = new LinearGradient();
	 * linearGradient.addColorStop(0, "#000000");
	 * linearGradient.addColorStop(0.5, "#000000");
	 * linearGradient.addColorStop(0.5, "#ffffff");
	 * linearGradient.addColorStop(1, "#ffffff");
	 * console.log(linearGradient.getColorStopCount());
	 */
	addColorStop(offset, color) {
		if (typeof offset !== "number" || !System.Number.isFinite(offset)) {
			return;
		}
		let stopColor = null;
		if (color === null || color === undefined) {
			stopColor = Color.transparent();
		}
		else if (typeof color === "string") {
			stopColor = Color.from(color);
		}
		else if (color instanceof Color) {
			stopColor = color;
		}
		if (stopColor === null) {
			return;
		}
		const clampedOffset = System.Math.min(System.Math.max(offset, 0), 1);
		// 같은 자리의 멈춤 뒤에 넣는다. (자리 차례, 같은 자리는 넣은 차례)
		const colorStopList = this.#colorStopList;
		let insertIndex = colorStopList.length;
		while (insertIndex > 0 && colorStopList[insertIndex - 1].offset > clampedOffset) {
			insertIndex -= 1;
		}
		colorStopList.splice(insertIndex, 0, { offset: clampedOffset, color: stopColor });
	}

	//==============================================================================
	// 색 멈춤 모두 지우기.
	//==============================================================================
	clearColorStops() {
		this.#colorStopList.length = 0;
	}

	//==============================================================================
	// 색 멈춤 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 색 멈춤 수.
	 */
	getColorStopCount() {
		return this.#colorStopList.length;
	}

	//==============================================================================
	// 색 멈춤의 자리 반환.
	//==============================================================================
	/**
	 * @param { number } index 멈춤 번호. (자리 차례)
	 * @returns { number } 자리. (0 ~ 1, 번호가 밖이면 0)
	 */
	getColorStopOffset(index) {
		const colorStop = this.#colorStopList[index];
		if (colorStop === undefined) {
			return 0;
		}
		return colorStop.offset;
	}

	//==============================================================================
	// 색 멈춤의 색 반환.
	//==============================================================================
	/**
	 * @param { number } index 멈춤 번호. (자리 차례)
	 * @returns { Color } 색. (번호가 밖이면 투명)
	 */
	getColorStopColor(index) {
		const colorStop = this.#colorStopList[index];
		if (colorStop === undefined) {
			return Color.transparent();
		}
		return colorStop.color;
	}

	//==============================================================================
	// 그러데이션 선 위 한 자리의 색 반환. (멈춤 사이는 알파를 곱하지 않은 RGBA 로 곧게 섞는다)
	//==============================================================================
	/**
	 * @param { number } offset 자리. (0 은 시작, 1 은 끝, 밖이면 첫 색이나 끝 색)
	 * @returns { Color } 그 자리의 색. (새 Color, 멈춤이 없으면 투명)
	 */
	getColorAt(offset) {
		const colorStopList = this.#colorStopList;
		const colorStopCount = colorStopList.length;
		if (colorStopCount === 0) {
			return Color.transparent();
		}
		// 자리보다 큰 첫 멈춤을 찾는다. (같은 자리의 멈춤이 여럿이면 뒤 것의 색을 쓴다)
		let upperIndex = 0;
		while (upperIndex < colorStopCount && colorStopList[upperIndex].offset <= offset) {
			upperIndex += 1;
		}
		if (upperIndex === 0) {
			return colorStopList[0].color.clone();
		}
		if (upperIndex === colorStopCount) {
			return colorStopList[colorStopCount - 1].color.clone();
		}
		const lowerStop = colorStopList[upperIndex - 1];
		const upperStop = colorStopList[upperIndex];
		const ratio = (offset - lowerStop.offset) / (upperStop.offset - lowerStop.offset);
		return Color.lerp(lowerStop.color, upperStop.color, ratio);
	}
}
