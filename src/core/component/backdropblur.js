//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Color } from "../../base/color.js";
import { Rect } from "../../base/rect.js";
import { Graphic } from "../graphic.js";
import { Component } from "../component.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 그릴 때마다 고쳐 쓰는 사각 영역. (graphic 의 그리기 함수는 받은 사각 영역을 그 자리에서 읽기만 하고 들고 있지 않는다)
const backdropBlurRect = new Rect();


//==============================================================================
// UI 뒤 흐림 컴포넌트. (노드 내용 크기의 둥근 네모 아래 화면을 흐려 까는 것, CSS backdrop-filter: blur(), 언리얼 UMG Background Blur)
// - 이 노드보다 먼저 그려진 화면(같은 노드의 앞 컴포넌트까지)을 내용 크기 경계에서 떠 와 시그마만큼 흐리고 둥근 네모로 깐다. (Graphic.drawBackdropBlur)
// - 흐린 판만 깐다. 유리 같은 색은 Paint 를 이 컴포넌트 뒤에 붙여 반투명하게 칠한다. (컴포넌트는 붙인 차례로 그린다)
// - 시그마는 CSS backdrop-filter: blur(10px) 의 10 과 같은 뜻이다. (가우스 표준편차, 내용 크기 단위)
// - 노드 투명도, 섞기 모드, 부모의 자르기와 마스크는 깐 그림에 걸린다. 투명도 층 안이면 그 층에 그린 것만 흐린다. (CSS 의 Backdrop Root 와 같다)
// - 무거운 기능이다. Graphic.setBackdropBlurEnabled(false)(품질 설정)면 흐리지 않고 대신 칠할 색(setFallbackColor)을 칠한다. (언리얼 LowQualityFallbackBrush)
//==============================================================================
/**
 * @example <caption>그림 위에 흐린 유리 판 깔기</caption>
 * import { Engine, EngineConfiguration, Scene, Vector2, WorldNode, Paint, BackdropBlur } from "./build/vanilla.js";
 *
 * class MainScene extends Scene {
 * 	async load(engine) {
 * 		await super.load(engine);
 * 		const root = this.getRoot();
 * 		const circleNode = new WorldNode();
 * 		circleNode.setContentSize(Vector2.create(200, 200));
 * 		circleNode.setLocalPosition(Vector2.create(260, 180));
 * 		const circlePaint = circleNode.addComponent(Paint);
 * 		circlePaint.setColor("#ff6633");
 * 		circlePaint.setRoundSize(100);
 * 		root.addChild(circleNode);
 * 		const glassNode = new WorldNode();
 * 		glassNode.setContentSize(Vector2.create(240, 140));
 * 		glassNode.setLocalPosition(Vector2.create(360, 180));
 * 		const backdropBlur = glassNode.addComponent(BackdropBlur);
 * 		backdropBlur.setBlurSigma(12);
 * 		backdropBlur.setRoundSize(16);
 * 		backdropBlur.setFallbackColor("rgba(230, 230, 240, 0.9)");
 * 		const glassPaint = glassNode.addComponent(Paint);
 * 		glassPaint.setColor("rgba(255, 255, 255, 0.25)");
 * 		glassPaint.setRoundSize(16);
 * 		root.addChild(glassNode);
 * 	}
 * }
 *
 * const engineConfiguration = new EngineConfiguration();
 * engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
 * const engine = new Engine(engineConfiguration);
 * engine.run(new MainScene());
 */
export class BackdropBlur extends Component {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #blurSigma; // 흐림 시그마. (CSS blur() 의 길이, 0 이상)
	/** @private @type { number } */ #roundSize; // 모서리 반지름.
	/** @private @type { Color } */ #fallbackColor; // 흐림을 끈 품질에서 대신 칠할 색.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();
		this.setComponentType("BackdropBlur");
		this.#blurSigma = 10;
		this.#roundSize = 0;
		this.#fallbackColor = Color.transparent();
	}

	//==============================================================================
	// 출력.
	// - 흐림을 끈 품질이면 대신 칠할 색으로 같은 꼴을 칠한다. (색이 투명하면 칠하지 않는다)
	//==============================================================================
	/**
	 * @param { Graphic } graphic 그래픽.
	 */
	draw(graphic) {
		const node = this.getNode();
		const rect = backdropBlurRect;
		rect.position.set(0, 0);
		if (typeof node.copyContentSizeTo === "function") {
			node.copyContentSizeTo(rect.size);
		}
		else {
			const contentSize = node.getContentSize();
			rect.size.set(contentSize.x, contentSize.y);
		}
		if (rect.size.x <= 0 || rect.size.y <= 0) {
			return;
		}
		if (graphic.isBackdropBlurEnabled()) {
			graphic.drawBackdropBlur(rect, this.#roundSize, this.#blurSigma);
			return;
		}
		const fallbackColor = this.#fallbackColor;
		if (fallbackColor.alpha <= 0) {
			return;
		}
		graphic.setFillColor(fallbackColor);
		if (this.#roundSize > 0) {
			graphic.drawRoundRect(rect, this.#roundSize);
		}
		else {
			graphic.drawRect(rect);
		}
	}

	//==============================================================================
	// 내용 영역 안에서만 그리는지 반환. (내용 크기의 사각형만 깐다)
	// - draw 를 덮어쓴 하위 클래스는 어디에 그리는지 모르므로 false.
	//==============================================================================
	/**
	 * @override
	 * @returns { boolean } 내용 영역 안에서만 그리면 참.
	 */
	isDrawnInsideContent() {
		return this.draw === BackdropBlur.prototype.draw;
	}

	//==============================================================================
	// 흐림 시그마 설정. (CSS backdrop-filter: blur() 의 길이와 같은 뜻, 가우스 표준편차)
	//==============================================================================
	/**
	 * @param { number } blurSigma 흐림 시그마. (내용 크기 단위, 0 이면 흐리지 않아 아무것도 깔지 않는다, 음수는 0, 유한한 수가 아니면 무시한다, 처음 10)
	 */
	setBlurSigma(blurSigma) {
		if (!System.Number.isFinite(blurSigma)) {
			return;
		}
		this.#blurSigma = System.Math.max(blurSigma, 0);
	}

	//==============================================================================
	// 흐림 시그마 반환.
	//==============================================================================
	/**
	 * @returns { number } 흐림 시그마.
	 */
	getBlurSigma() {
		return this.#blurSigma;
	}

	//==============================================================================
	// 귀퉁이 둥근 정도 설정. (그 위에 칠하는 Paint 의 둥근 크기와 같게 준다)
	//==============================================================================
	/**
	 * @param { number } roundSize 모서리 반지름. (내용 크기 단위, 0 이하면 곧은 모서리, 짧은 변의 반을 넘으면 반으로 자른다, 처음 0)
	 */
	setRoundSize(roundSize) {
		this.#roundSize = roundSize;
	}

	//==============================================================================
	// 귀퉁이 둥근 정도 반환.
	//==============================================================================
	/**
	 * @returns { number } 모서리 반지름.
	 */
	getRoundSize() {
		return this.#roundSize;
	}

	//==============================================================================
	// 대신 칠할 색 설정. (흐림을 끈 품질에서 같은 꼴로 칠한다)
	//==============================================================================
	/**
	 * @param { Color | string } other 대신 칠할 색. (Color 나 "#rrggbb(aa)", "rgb(a)(...)" 글, null 이나 undefined 면 투명, 그 밖의 값은 무시한다, 처음 투명)
	 */
	setFallbackColor(other) {
		if (other === null || other === undefined) {
			this.#fallbackColor = Color.transparent();
		}
		else if (typeof other === "string") {
			this.#fallbackColor = Color.from(other);
		}
		else if (other instanceof Color) {
			this.#fallbackColor = other;
		}
	}

	//==============================================================================
	// 대신 칠할 색 반환.
	//==============================================================================
	/**
	 * @returns { Color } 대신 칠할 색.
	 */
	getFallbackColor() {
		return this.#fallbackColor;
	}
}
