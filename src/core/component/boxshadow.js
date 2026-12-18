//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Color } from "../../base/color.js";
import { Rect } from "../../base/rect.js";
import { Vector2 } from "../../base/vector2.js";
import { Graphic } from "../graphic.js";
import { Component } from "../component.js";
import { BlurredRoundRectShadow, cssBlurRadiusToSigma } from "../blurshadow.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 그릴 때마다 고쳐 쓰는 그림자 꼴과 내용 크기. (그림자 그리개는 받은 값을 그 자리에서 읽기만 하고 들고 있지 않는다)
const boxShadowRect = new Rect();
const boxShadowContentSize = new Vector2();


//==============================================================================
// 번진 그림자 꼴의 모서리 반지름. (CSS 배경과 테두리 3 판의 그림자 꼴 셈, 러스트 판 calculate_spread_corner_radius)
// - 번짐이 양수면 반지름에 번짐을 더한다. 다만 반지름이 번짐보다 작으면 번짐에 1 + (반지름 / 번짐 - 1)^3 을 곱해 더한다. (작은 모서리가 갑자기 둥글어지지 않게)
// - 번짐이 음수면 반지름에서 빼고 0 아래로 내리지 않는다. 반지름이 0 이면 번져도 0 이다.
//==============================================================================
/**
 * @param { number } cornerRadius 내용 크기 꼴의 모서리 반지름. (0 이상)
 * @param { number } spreadRadius 번짐. (음수면 줄어든다)
 * @returns { number } 번진 꼴의 모서리 반지름.
 */
function calculateSpreadCornerRadius(cornerRadius, spreadRadius) {
	if (cornerRadius <= 0) {
		return 0;
	}
	if (spreadRadius < 0) {
		return System.Math.max(cornerRadius + spreadRadius, 0);
	}
	if (cornerRadius >= spreadRadius) {
		return cornerRadius + spreadRadius;
	}
	const ratioOffset = cornerRadius / spreadRadius - 1;
	return cornerRadius + spreadRadius * (1 + ratioOffset * ratioOffset * ratioOffset);
}


//==============================================================================
// 상자 그림자 컴포넌트. (노드 내용 크기의 둥근 네모가 드리우는 바깥 그림자, CSS box-shadow 의 바깥 그림자)
// - 색, 밀기(x, y), 흐림 반경, 번짐, 모서리 반지름을 CSS box-shadow 와 같은 뜻으로 받는다. 흐림 반경의 반을 가우스 시그마로 쓴다. (블링크와 같다)
// - 모양을 덮인 정도로 구워 가우스로 흐린 그림 한 장을 그린다. 크기, 모서리, 흐림, 배율, 색이 같으면 다시 굽지 않는다. (러스트 판과 같은 셈, 같은 그림)
// - 그림자만 그린다. 판은 Paint 나 Sprite 를 이 컴포넌트 뒤에 붙여 그 위에 칠한다. (컴포넌트는 붙인 차례로 그린다)
// - CSS 와 다른 점: CSS 는 상자 밑의 그림자를 잘라 내지만 이 컴포넌트는 자르지 않는다. (유니티 UI Shadow, 고도 StyleBoxFlat 그림자처럼) 비치는 판 밑으로는 그림자가 비친다.
//==============================================================================
/**
 * @example <caption>둥근 카드에 그림자 드리우기</caption>
 * import { Engine, EngineConfiguration, Scene, Vector2, WorldNode, Paint, BoxShadow } from "./build/vanilla.js";
 *
 * class MainScene extends Scene {
 * 	async load(engine) {
 * 		await super.load(engine);
 * 		const root = this.getRoot();
 * 		const cardNode = new WorldNode();
 * 		cardNode.setContentSize(Vector2.create(240, 140));
 * 		cardNode.setLocalPosition(Vector2.create(200, 110));
 * 		const boxShadow = cardNode.addComponent(BoxShadow);
 * 		boxShadow.setColor("rgba(0, 0, 0, 0.4)");
 * 		boxShadow.setOffset(Vector2.create(0, 6));
 * 		boxShadow.setBlurRadius(20);
 * 		boxShadow.setRoundSize(16);
 * 		const paint = cardNode.addComponent(Paint);
 * 		paint.setColor("#ffffff");
 * 		paint.setRoundSize(16);
 * 		root.addChild(cardNode);
 * 	}
 * }
 *
 * const engineConfiguration = new EngineConfiguration();
 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
 * const engine = new Engine(engineConfiguration);
 * engine.run(new MainScene());
 */
export class BoxShadow extends Component {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Color } */ #color; // 그림자 색.
	/** @private @type { Vector2 } */ #offset; // 그림자 밀기.
	/** @private @type { number } */ #blurRadius; // 흐림 반경. (CSS 와 같다, 0 이상)
	/** @private @type { number } */ #spreadRadius; // 번짐. (음수면 줄어든다)
	/** @private @type { number } */ #roundSize; // 내용 크기 꼴의 모서리 반지름.
	/** @private @type { BlurredRoundRectShadow } */ #shadow; // 그림자의 구운 그림.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.setComponentType("BoxShadow");
		this.#color = Color.create(0, 0, 0, 0.5);
		this.#offset = Vector2.create(0, 4);
		this.#blurRadius = 8;
		this.#spreadRadius = 0;
		this.#roundSize = 0;
		this.#shadow = new BlurredRoundRectShadow();
	}

	//==============================================================================
	// 출력.
	// - 그림자 꼴은 내용 크기 사각형을 번짐만큼 넓힌 것이고, 모서리는 내용 크기 꼴의 반지름(짧은 변의 반까지)에서 CSS 셈으로 번진다.
	// - 번진 꼴의 너비나 높이가 0 이하이거나 색이 투명하면 그리지 않는다.
	//==============================================================================
	/**
	 * @param { Graphic } graphic 그래픽.
	 */
	draw(graphic) {
		const color = this.#color;
		if (color.alpha <= 0) {
			return;
		}
		const contentSize = this.#readContentSize();
		const spreadRadius = this.#spreadRadius;
		const width = contentSize.x + spreadRadius * 2;
		const height = contentSize.y + spreadRadius * 2;
		if (width <= 0 || height <= 0) {
			return;
		}
		const rect = boxShadowRect;
		rect.position.set(-spreadRadius, -spreadRadius);
		rect.size.set(width, height);
		const roundSize = System.Math.min(System.Math.max(this.#roundSize, 0), contentSize.x * 0.5, contentSize.y * 0.5);
		const cornerRadius = calculateSpreadCornerRadius(roundSize, spreadRadius);
		this.#shadow.draw(graphic, rect, cornerRadius, this.#offset, cssBlurRadiusToSigma(this.#blurRadius), color);
	}

	//==============================================================================
	// 그리는 사각형을 rect 에 적기. (번진 꼴을 밀고, 흐림이 닿는 3 시그마에 한 픽셀을 더해 넓힌 것)
	// - draw 를 덮어쓴 하위 클래스는 어디에 그리는지 모르므로 false.
	//==============================================================================
	/**
	 * @override
	 * @param { Rect } rect 그리는 사각형을 적을 곳. (노드 내용 영역의 왼쪽 위가 원점)
	 * @returns { boolean } rect 에 적었으면 참.
	 */
	calculateDrawnRect(rect) {
		if (this.draw !== BoxShadow.prototype.draw || this.getNode() === null || this.getNode() === undefined) {
			return false;
		}
		const contentSize = this.#readContentSize();
		const spreadRadius = this.#spreadRadius;
		const width = contentSize.x + spreadRadius * 2;
		const height = contentSize.y + spreadRadius * 2;
		if (width <= 0 || height <= 0) {
			rect.position.set(0, 0);
			rect.size.set(0, 0);
			return true;
		}
		const margin = System.Math.ceil(cssBlurRadiusToSigma(this.#blurRadius) * 3) + 1;
		rect.position.set(this.#offset.x - spreadRadius - margin, this.#offset.y - spreadRadius - margin);
		rect.size.set(width + margin * 2, height + margin * 2);
		return true;
	}

	//==============================================================================
	// 노드의 내용 크기 읽기. (고쳐 쓰는 벡터에 담아 준다)
	//==============================================================================
	/**
	 * @returns { Vector2 } 내용 크기.
	 */
	#readContentSize() {
		const node = this.getNode();
		const contentSize = boxShadowContentSize;
		if (typeof node.copyContentSizeTo === "function") {
			node.copyContentSizeTo(contentSize);
		}
		else {
			const nodeContentSize = node.getContentSize();
			contentSize.set(nodeContentSize.x, nodeContentSize.y);
		}
		return contentSize;
	}

	//==============================================================================
	// 색상 설정.
	//==============================================================================
	/**
	 * @param { Color | string } other 그림자 색. (Color 나 "#rrggbb(aa)", "rgb(a)(...)" 글, null 이나 undefined 면 투명, 그 밖의 값은 무시한다, 처음 검정 알파 0.5)
	 */
	setColor(other) {
		if (other === null || other === undefined) {
			this.#color = Color.transparent();
		}
		else if (typeof other === "string") {
			this.#color = Color.from(other);
		}
		else if (other instanceof Color) {
			this.#color = other;
		}
	}

	//==============================================================================
	// 색상 반환.
	//==============================================================================
	/**
	 * @returns { Color } 그림자 색.
	 */
	getColor() {
		return this.#color;
	}

	//==============================================================================
	// 그림자 밀기 설정. (CSS box-shadow 의 x, y 밀기)
	//==============================================================================
	/**
	 * @param { Vector2 } offset 그림자 밀기. (내용 크기 단위, 오른쪽과 아래가 양수, 값을 옮겨 적는다, 처음 (0, 4))
	 */
	setOffset(offset) {
		this.#offset.set(offset.x, offset.y);
		this.markDrawnRectDirty();
	}

	//==============================================================================
	// 그림자 밀기 반환.
	//==============================================================================
	/**
	 * @returns { Vector2 } 그림자 밀기. (복제본)
	 */
	getOffset() {
		return this.#offset.clone();
	}

	//==============================================================================
	// 흐림 반경 설정. (CSS box-shadow 의 흐림 반경, 반이 가우스 시그마)
	//==============================================================================
	/**
	 * @param { number } blurRadius 흐림 반경. (내용 크기 단위, 0 이면 흐리지 않는다, 음수는 0, 유한한 수가 아니면 무시한다, 처음 8)
	 */
	setBlurRadius(blurRadius) {
		if (!System.Number.isFinite(blurRadius)) {
			return;
		}
		this.#blurRadius = System.Math.max(blurRadius, 0);
		this.markDrawnRectDirty();
	}

	//==============================================================================
	// 흐림 반경 반환.
	//==============================================================================
	/**
	 * @returns { number } 흐림 반경.
	 */
	getBlurRadius() {
		return this.#blurRadius;
	}

	//==============================================================================
	// 번짐 설정. (CSS box-shadow 의 번짐 반경)
	//==============================================================================
	/**
	 * @param { number } spreadRadius 번짐. (내용 크기 단위, 양수면 그림자 꼴이 사방으로 넓어지고 음수면 줄어든다, 유한한 수가 아니면 무시한다, 처음 0)
	 */
	setSpreadRadius(spreadRadius) {
		if (!System.Number.isFinite(spreadRadius)) {
			return;
		}
		this.#spreadRadius = spreadRadius;
		this.markDrawnRectDirty();
	}

	//==============================================================================
	// 번짐 반환.
	//==============================================================================
	/**
	 * @returns { number } 번짐.
	 */
	getSpreadRadius() {
		return this.#spreadRadius;
	}

	//==============================================================================
	// 귀퉁이 둥근 정도 설정. (내용 크기 꼴 기준, 그 위에 칠하는 Paint 의 둥근 크기와 같게 준다)
	//==============================================================================
	/**
	 * @param { number } roundSize 내용 크기 꼴의 모서리 반지름. (내용 크기 단위, 0 이하면 곧은 모서리, 짧은 변의 반을 넘으면 반으로 자른다, 처음 0)
	 */
	setRoundSize(roundSize) {
		this.#roundSize = roundSize;
	}

	//==============================================================================
	// 귀퉁이 둥근 정도 반환.
	//==============================================================================
	/**
	 * @returns { number } 내용 크기 꼴의 모서리 반지름.
	 */
	getRoundSize() {
		return this.#roundSize;
	}
}
