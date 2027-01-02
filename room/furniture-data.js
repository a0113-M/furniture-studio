/* 暖屋日记 · 家具基础数据 + 管理员修复存档
 * 空房间 index.html 与家具修复台 editor.html 共用；修复结果由 FurniStore 合并覆盖基础数据。
 */
(function () {
  'use strict';

  var FURNI_ORDER = ['bed', 'wardrobe', 'nightstand', 'sofa', 'armchair', 'coffee', 'tvstand', 'rug', 'lamp', 'plant', 'dining', 'chair', 'sideboard', 'desk', 'bookshelf', 'toilet', 'vanity', 'bathtub', 'kitchen', 'fridge'];
  var FURNI_CATS = [
    { id: 'bedroom', name: '卧室', types: ['bed', 'wardrobe', 'nightstand', 'rug', 'lamp'] },
    { id: 'living', name: '客厅', types: ['sofa', 'armchair', 'coffee', 'tvstand', 'rug', 'lamp', 'plant'] },
    { id: 'dining', name: '餐厅', types: ['dining', 'chair', 'sideboard'] },
    { id: 'study', name: '书房', types: ['desk', 'chair', 'bookshelf', 'lamp', 'plant'] },
    { id: 'bath', name: '卫浴', types: ['toilet', 'vanity', 'bathtub'] },
    { id: 'kitchen', name: '厨房', types: ['kitchen', 'fridge', 'sideboard'] }
  ];
  var FURNI_TYPES = {
    bed: {
      name: '床', w: 1.50, d: 2.00,
      icon: '<svg viewBox="0 0 24 24"><path d="M3 19v-8m0 4h18v4M3 15h6v-5h5v5"/><circle cx="17.2" cy="12.6" r="1.7"/></svg>',
      boxes: [
        [-0.75, 0.75, 0, 0.28, -1.00, 1.00, '#d9a474'],
        [-0.75, 0.75, 0, 0.95, -1.00, -0.88, '#cf9868'],
        [-0.60, 0.60, 0.25, 0.85, -0.885, -0.86, '#e6b688'],
        [-0.68, 0.68, 0.28, 0.52, -0.85, 0.95, '#fbf3e4'],
        [-0.70, 0.70, 0.50, 0.60, -0.15, 0.98, '#ea9480'],
        [-0.70, 0.70, 0.60, 0.64, -0.25, -0.10, '#fff7ea'],
        [-0.70, 0.70, 0.60, 0.645, 0.52, 0.86, '#7ab8b0'],
        [-0.55, -0.05, 0.52, 0.66, -0.80, -0.42, '#fffdf8'],
        [0.05, 0.55, 0.52, 0.66, -0.80, -0.42, '#fffdf8']
      ]
    },
    wardrobe: {
      name: '衣柜', w: 1.25, d: 0.62,
      icon: '<svg viewBox="0 0 24 24"><rect x="4.5" y="3.5" width="15" height="17" rx="2"/><path d="M12 3.5v17M4.5 14h15M8 7l-1 3.2M15.5 7l1 3.2"/></svg>',
      boxes: [
        [-0.625, 0.625, 0, 1.95, -0.31, 0.31, '#f6e5c9'],
        [-0.66, 0.66, 1.95, 2.03, -0.34, 0.34, '#ecd4b0'],
        [-0.58, -0.03, 0.12, 1.86, 0.31, 0.345, '#7ab8b0'],
        [0.03, 0.58, 0.12, 1.86, 0.31, 0.345, '#7ab8b0'],
        [-0.13, -0.07, 0.95, 1.22, 0.345, 0.38, '#edb95e'],
        [0.07, 0.13, 0.95, 1.22, 0.345, 0.38, '#edb95e']
      ]
    },
    desk: {
      name: '书桌', w: 1.25, d: 0.62,
      icon: '<svg viewBox="0 0 24 24"><path d="M3 8h18M5 8v11M19 8v11M9 12h6v4H9z"/></svg>',
      boxes: [
        [-0.625, 0.625, 0.68, 0.75, -0.31, 0.31, '#e4b281'],
        [-0.60, -0.52, 0, 0.68, -0.28, -0.20, '#cf9868'],
        [-0.60, -0.52, 0, 0.68, 0.20, 0.28, '#cf9868'],
        [0.28, 0.60, 0.04, 0.68, -0.28, 0.28, '#f6e5c9'],
        [0.32, 0.56, 0.38, 0.42, 0.28, 0.32, '#edb95e'],
        [0.32, 0.56, 0.10, 0.14, 0.28, 0.32, '#edb95e'],
        [-0.30, 0.04, 0.75, 0.79, -0.10, 0.16, '#79b6ad'],
        [-0.46, -0.36, 0.75, 0.85, 0.02, 0.12, '#e98f76']
      ]
    },
    chair: {
      name: '椅子', w: 0.48, d: 0.50,
      icon: '<svg viewBox="0 0 24 24"><path d="M7 3v9h10V3M7 12v9M17 12v9M7 16h10"/></svg>',
      boxes: [
        [-0.22, 0.22, 0.40, 0.47, -0.24, 0.24, '#f0a085'],
        [-0.22, 0.22, 0.47, 0.90, -0.25, -0.17, '#d88f72'],
        [-0.20, -0.14, 0, 0.40, -0.22, -0.16, '#c99366'],
        [0.14, 0.20, 0, 0.40, -0.22, -0.16, '#c99366'],
        [-0.20, -0.14, 0, 0.40, 0.16, 0.22, '#c99366'],
        [0.14, 0.20, 0, 0.40, 0.16, 0.22, '#c99366']
      ]
    },
    sofa: {
      name: '沙发', w: 1.85, d: 0.88,
      icon: '<svg viewBox="0 0 24 24"><path d="M5 12V9a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3M4 12a1.5 1.5 0 0 1 3 0v2h10v-2a1.5 1.5 0 0 1 3 0v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4zM6 18v2M18 18v2"/></svg>',
      boxes: [
        [-0.925, 0.925, 0.12, 0.42, -0.44, 0.44, '#e58d74'],
        [-0.925, 0.925, 0.42, 0.84, -0.44, -0.24, '#dc7d63'],
        [-0.925, -0.73, 0.42, 0.64, -0.44, 0.44, '#e58d74'],
        [0.73, 0.925, 0.42, 0.64, -0.44, 0.44, '#e58d74'],
        [-0.70, -0.02, 0.42, 0.53, -0.22, 0.42, '#f2a68e'],
        [0.02, 0.70, 0.42, 0.53, -0.22, 0.42, '#f2a68e'],
        [-0.66, -0.04, 0.55, 0.82, -0.26, -0.15, '#ee9a81'],
        [0.04, 0.66, 0.55, 0.82, -0.26, -0.15, '#ee9a81'],
        [-0.66, -0.42, 0.53, 0.76, -0.14, 0.04, '#edb95e'],
        [0.44, 0.68, 0.53, 0.76, -0.14, 0.04, '#7ab8b0'],
        [-0.88, -0.76, 0, 0.12, -0.36, -0.24, '#c99366'],
        [-0.88, -0.76, 0, 0.12, 0.24, 0.36, '#c99366'],
        [0.76, 0.88, 0, 0.12, -0.36, -0.24, '#c99366'],
        [0.76, 0.88, 0, 0.12, 0.24, 0.36, '#c99366']
      ]
    },
    coffee: {
      name: '茶几', w: 0.95, d: 0.55,
      icon: '<svg viewBox="0 0 24 24"><path d="M4 10h16v3H4zM6 13v7M18 13v7M8 5h8v4H8z"/></svg>',
      boxes: [
        [-0.475, 0.475, 0.36, 0.42, -0.275, 0.275, '#82bdb4'],
        [-0.42, -0.34, 0, 0.36, -0.22, -0.14, '#c99366'],
        [0.34, 0.42, 0, 0.36, -0.22, -0.14, '#c99366'],
        [-0.42, -0.34, 0, 0.36, 0.14, 0.22, '#c99366'],
        [0.34, 0.42, 0, 0.36, 0.14, 0.22, '#c99366'],
        [-0.18, 0.10, 0.42, 0.47, -0.12, 0.12, '#f5e5ca'],
        [0.14, 0.32, 0.42, 0.455, -0.16, -0.02, '#74b5ac'],
        [0.16, 0.30, 0.455, 0.48, -0.14, -0.04, '#e9826d']
      ]
    },
    dining: {
      name: '餐桌', w: 1.35, d: 0.80,
      icon: '<svg viewBox="0 0 24 24"><path d="M3 9h18v3H3zM6 12v8M18 12v8M9 9V6M15 9V6"/></svg>',
      boxes: [
        [-0.675, 0.675, 0.68, 0.75, -0.40, 0.40, '#e3b07f'],
        [-0.62, -0.54, 0, 0.68, -0.34, -0.26, '#cf9868'],
        [0.54, 0.62, 0, 0.68, -0.34, -0.26, '#cf9868'],
        [-0.62, -0.54, 0, 0.68, 0.26, 0.34, '#cf9868'],
        [0.54, 0.62, 0, 0.68, 0.26, 0.34, '#cf9868'],
        [-0.055, 0.055, 0.75, 0.88, -0.055, 0.055, '#8fc1b8'],
        [-0.012, 0.012, 0.88, 0.97, -0.012, 0.012, '#5e9f68'],
        [-0.055, 0.055, 0.95, 1.03, -0.055, 0.055, '#f4c15a']
      ]
    },
    bookshelf: {
      name: '书架', w: 1.05, d: 0.40,
      icon: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="1"/><path d="M5 9h14M5 15h14M9 3v6M13 9v6M15 15v6"/></svg>',
      boxes: [
        // 开放式书架：背板 + 底板 + 顶板 + 两侧板 + 三块隔板，书真正站在隔板上
        [-0.525, 0.525, 0.06, 1.80, -0.20, -0.15, '#e6b98b'],
        [-0.525, 0.525, 0, 0.08, -0.20, 0.20, '#d8a777'],
        [-0.55, 0.55, 1.80, 1.88, -0.22, 0.22, '#d8a777'],
        [-0.525, -0.455, 0.08, 1.80, -0.20, 0.20, '#eec195'],
        [0.455, 0.525, 0.08, 1.80, -0.20, 0.20, '#eec195'],
        [-0.455, 0.455, 0.55, 0.60, -0.20, 0.20, '#e3b383'],
        [-0.455, 0.455, 1.05, 1.10, -0.20, 0.20, '#e3b383'],
        [-0.455, 0.455, 1.45, 1.50, -0.20, 0.20, '#e3b383'],
        // 第一层书（站在底板上）
        [-0.43, -0.34, 0.08, 0.46, 0.00, 0.16, '#e9826d'],
        [-0.33, -0.25, 0.08, 0.42, 0.00, 0.16, '#ecc06a'],
        [-0.24, -0.13, 0.08, 0.48, 0.00, 0.16, '#74b5ac'],
        [-0.12, -0.02, 0.08, 0.40, 0.00, 0.16, '#8aa9d6'],
        [0.06, 0.16, 0.08, 0.45, 0.00, 0.16, '#e8a7a0'],
        [0.18, 0.28, 0.08, 0.38, 0.00, 0.16, '#9fd2c9'],
        // 第二层书（站在第一块隔板上）
        [-0.43, -0.33, 0.60, 0.93, 0.00, 0.16, '#ecc06a'],
        [-0.32, -0.21, 0.60, 0.90, 0.00, 0.16, '#74b5ac'],
        [-0.19, -0.09, 0.60, 0.97, 0.00, 0.16, '#e9826d'],
        [0.05, 0.14, 0.60, 0.88, 0.00, 0.16, '#8aa9d6'],
        [0.16, 0.27, 0.60, 0.95, 0.00, 0.16, '#e8a7a0'],
        // 第三层书（站在第二块隔板上）
        [-0.42, -0.32, 1.10, 1.41, 0.00, 0.16, '#8aa9d6'],
        [-0.30, -0.19, 1.10, 1.39, 0.00, 0.16, '#ecc06a'],
        [-0.12, -0.01, 1.10, 1.43, 0.00, 0.16, '#e9826d'],
        [0.11, 0.21, 1.10, 1.35, 0.00, 0.16, '#9fd2c9'],
        // 顶部装饰
        [-0.10, 0.10, 1.88, 2.01, -0.06, 0.06, '#e9826d'],
        [-0.36, -0.24, 1.88, 1.98, -0.05, 0.05, '#dd9a73'],
        [-0.42, -0.18, 1.98, 2.13, -0.07, 0.07, '#7fbd83']
      ]
    },
    rug: {
      name: '地毯', w: 1.90, d: 1.30,
      icon: '<svg viewBox="0 0 24 24"><rect x="3.5" y="6" width="17" height="12" rx="2"/><rect x="6.5" y="8.5" width="11" height="7" rx="1.2"/></svg>',
      boxes: [
        [-0.95, 0.95, 0, 0.022, -0.65, 0.65, '#f6e6cf'],
        [-0.76, 0.76, 0.022, 0.026, -0.48, 0.48, '#efc3b0'],
        [-0.40, 0.40, 0.026, 0.030, -0.24, 0.24, '#8fc1b8']
      ]
    },
    lamp: {
      name: '落地灯', w: 0.42, d: 0.42,
      icon: '<svg viewBox="0 0 24 24"><path d="M8 3h8l2 6H6zM12 9v11M8 20.5h8"/></svg>',
      boxes: [
        [-0.16, 0.16, 0, 0.05, -0.16, 0.16, '#c99366'],
        [-0.035, 0.035, 0.05, 1.18, -0.035, 0.035, '#cfa068'],
        [-0.21, 0.21, 1.16, 1.54, -0.21, 0.21, '#ffdf9b'],
        [-0.13, 0.13, 1.54, 1.58, -0.13, 0.13, '#f3c46f']
      ]
    },
    plant: {
      name: '绿植', w: 0.62, d: 0.62,
      icon: '<svg viewBox="0 0 24 24"><path d="M12 21v-7M12 14c0-4 2.8-6.2 7-6.2 0 3.8-2.2 6.2-7 6.2zM12 16c0-3-1.8-5-6-5 0 2.8 1.8 5 6 5zM8 21h8"/></svg>',
      boxes: [
        [-0.17, 0.17, 0, 0.30, -0.17, 0.17, '#dd9a73'],
        [-0.20, 0.20, 0.30, 0.36, -0.20, 0.20, '#c98662'],
        [-0.03, 0.03, 0.36, 0.66, -0.03, 0.03, '#5e9f68'],
        [-0.31, 0.31, 0.60, 0.78, -0.11, 0.11, '#7fbd83'],
        [-0.11, 0.11, 0.66, 0.86, -0.29, 0.29, '#6cae76'],
        [-0.22, 0.22, 0.84, 1.00, -0.09, 0.09, '#8dc891']
      ]
    },
    nightstand: {
      name: '床头柜', w: 0.54, d: 0.46,
      boxes: [
        [-0.25, 0.25, 0.06, 0.46, -0.21, 0.21, '#e6b88a'],
        [-0.27, 0.27, 0.46, 0.50, -0.23, 0.23, '#d9a474'],
        [-0.20, 0.20, 0.28, 0.40, 0.21, 0.23, '#f6e5c9'],
        [-0.20, 0.20, 0.10, 0.24, 0.21, 0.23, '#f6e5c9'],
        [-0.035, 0.035, 0.30, 0.37, 0.23, 0.26, '#edb95e'],
        [-0.035, 0.035, 0.13, 0.20, 0.23, 0.26, '#edb95e'],
        [-0.22, -0.14, 0, 0.06, -0.18, -0.10, '#c99366'],
        [0.14, 0.22, 0, 0.06, -0.18, -0.10, '#c99366'],
        [-0.22, -0.14, 0, 0.06, 0.10, 0.18, '#c99366'],
        [0.14, 0.22, 0, 0.06, 0.10, 0.18, '#c99366'],
        [-0.12, 0.04, 0.50, 0.53, -0.06, 0.08, '#79b6ad']
      ]
    },
    armchair: {
      name: '扶手椅', w: 0.96, d: 0.90,
      boxes: [
        [-0.46, 0.46, 0.12, 0.42, -0.44, 0.42, '#8ac4bb'],
        [-0.46, 0.46, 0.42, 0.88, -0.44, -0.24, '#7ab8b0'],
        [-0.46, -0.30, 0.42, 0.66, -0.44, 0.42, '#8ac4bb'],
        [0.30, 0.46, 0.42, 0.66, -0.44, 0.42, '#8ac4bb'],
        [-0.30, 0.30, 0.42, 0.54, -0.22, 0.40, '#a5d5cd'],
        [-0.28, 0.28, 0.54, 0.84, -0.26, -0.14, '#9ed0c8'],
        [-0.20, -0.02, 0.54, 0.76, -0.12, 0.02, '#edb95e'],
        [-0.42, -0.30, 0, 0.12, -0.36, -0.24, '#c99366'],
        [-0.42, -0.30, 0, 0.12, 0.24, 0.36, '#c99366'],
        [0.30, 0.42, 0, 0.12, -0.36, -0.24, '#c99366'],
        [0.30, 0.42, 0, 0.12, 0.24, 0.36, '#c99366']
      ]
    },
    tvstand: {
      name: '电视柜', w: 1.70, d: 0.46,
      boxes: [
        [-0.825, 0.825, 0, 0.42, -0.21, 0.21, '#f3dfc2'],
        [-0.85, 0.85, 0.42, 0.47, -0.23, 0.23, '#e3b07f'],
        [-0.78, -0.04, 0.06, 0.36, 0.21, 0.235, '#7ab8b0'],
        [0.04, 0.78, 0.06, 0.36, 0.21, 0.235, '#7ab8b0'],
        [-0.10, -0.05, 0.18, 0.24, 0.235, 0.265, '#edb95e'],
        [0.05, 0.10, 0.18, 0.24, 0.235, 0.265, '#edb95e'],
        [-0.22, 0.22, 0.47, 0.51, -0.10, 0.10, '#55626a'],
        [-0.035, 0.035, 0.51, 0.62, -0.03, 0.03, '#55626a'],
        [-0.58, 0.58, 0.60, 1.06, -0.02, 0.04, '#4f5b62'],
        [-0.52, 0.52, 0.66, 1.00, 0.04, 0.048, '#718896']
      ]
    },
    sideboard: {
      name: '餐边柜', w: 1.35, d: 0.50,
      boxes: [
        [-0.675, 0.675, 0.06, 0.82, -0.225, 0.225, '#f6e5c9'],
        [-0.70, 0.70, 0.82, 0.88, -0.25, 0.25, '#e3b07f'],
        [-0.64, -0.56, 0, 0.06, -0.19, -0.11, '#c99366'],
        [0.56, 0.64, 0, 0.06, -0.19, -0.11, '#c99366'],
        [-0.64, -0.56, 0, 0.06, 0.11, 0.19, '#c99366'],
        [0.56, 0.64, 0, 0.06, 0.11, 0.19, '#c99366'],
        [-0.62, -0.04, 0.12, 0.76, 0.225, 0.25, '#7ab8b0'],
        [0.04, 0.62, 0.12, 0.76, 0.225, 0.25, '#7ab8b0'],
        [-0.11, -0.06, 0.38, 0.46, 0.25, 0.28, '#edb95e'],
        [0.06, 0.11, 0.38, 0.46, 0.25, 0.28, '#edb95e'],
        [-0.10, 0.10, 0.88, 1.04, -0.08, 0.08, '#e9826d'],
        [-0.02, 0.02, 1.00, 1.12, -0.02, 0.02, '#5e9f68'],
        [0.12, 0.24, 0.88, 0.94, -0.06, 0.06, '#f5e5ca']
      ]
    },
    toilet: {
      name: '马桶', w: 0.46, d: 0.72,
      boxes: [
        [-0.15, 0.15, 0, 0.30, -0.02, 0.22, '#f1ece2'],
        [-0.18, 0.18, 0, 0.52, -0.34, -0.10, '#f7f4ed'],
        [-0.20, 0.20, 0.30, 0.42, -0.02, 0.32, '#fffdf8'],
        [-0.21, 0.21, 0.42, 0.47, -0.02, 0.34, '#f1ece2'],
        [-0.21, 0.21, 0.47, 0.82, -0.34, -0.10, '#fffdf8'],
        [-0.23, 0.23, 0.82, 0.86, -0.36, -0.08, '#f1ece2'],
        [-0.06, 0.06, 0.86, 0.88, -0.25, -0.18, '#edb95e']
      ]
    },
    vanity: {
      name: '洗手台', w: 0.90, d: 0.56,
      boxes: [
        [-0.43, 0.43, 0.12, 0.72, -0.25, 0.25, '#f3dfc2'],
        [-0.40, -0.33, 0, 0.12, -0.21, -0.14, '#c99366'],
        [0.33, 0.40, 0, 0.12, -0.21, -0.14, '#c99366'],
        [-0.40, -0.33, 0, 0.12, 0.14, 0.21, '#c99366'],
        [0.33, 0.40, 0, 0.12, 0.14, 0.21, '#c99366'],
        [-0.39, -0.03, 0.18, 0.66, 0.25, 0.27, '#7ab8b0'],
        [0.03, 0.39, 0.18, 0.66, 0.25, 0.27, '#7ab8b0'],
        [-0.10, -0.05, 0.38, 0.46, 0.27, 0.30, '#edb95e'],
        [0.05, 0.10, 0.38, 0.46, 0.27, 0.30, '#edb95e'],
        [-0.46, 0.46, 0.72, 0.78, -0.28, 0.28, '#fffdf8'],
        [-0.22, 0.22, 0.78, 0.86, -0.16, 0.14, '#d9edf2'],
        [-0.16, 0.16, 0.855, 0.868, -0.10, 0.08, '#a9d6e0'],
        [-0.03, 0.03, 0.78, 0.98, -0.25, -0.19, '#cfd6d8'],
        [-0.03, 0.03, 0.94, 0.99, -0.25, -0.11, '#cfd6d8']
      ]
    },
    bathtub: {
      name: '浴缸', w: 1.62, d: 0.80,
      boxes: [
        [-0.80, 0.80, 0, 0.20, -0.39, 0.39, '#eaf4f3'],
        [-0.80, 0.80, 0.20, 0.58, 0.27, 0.39, '#f5fbfa'],
        [-0.80, 0.80, 0.20, 0.58, -0.39, -0.27, '#e6f1f0'],
        [-0.80, -0.68, 0.20, 0.58, -0.27, 0.27, '#e6f1f0'],
        [0.68, 0.80, 0.20, 0.58, -0.27, 0.27, '#f5fbfa'],
        [-0.68, 0.68, 0.20, 0.46, -0.27, 0.27, '#a9dbe8'],
        [-0.54, 0.18, 0.46, 0.475, -0.16, 0.08, '#c9edf4'],
        [-0.78, -0.56, 0.58, 0.62, 0.24, 0.38, '#f2a68e'],
        [-0.72, -0.64, 0.58, 0.82, -0.34, -0.26, '#cfd6d8'],
        [-0.72, -0.64, 0.78, 0.82, -0.34, -0.14, '#cfd6d8']
      ]
    },
    kitchen: {
      name: '厨房台', w: 1.70, d: 0.66,
      boxes: [
        [-0.825, 0.825, 0.06, 0.82, -0.31, 0.31, '#f3dfc2'],
        [-0.80, 0.80, 0, 0.06, -0.28, 0.28, '#c99366'],
        [-0.85, 0.85, 0.82, 0.88, -0.33, 0.33, '#eae4d8'],
        [-0.79, -0.44, 0.12, 0.76, 0.31, 0.335, '#7ab8b0'],
        [-0.40, -0.05, 0.12, 0.76, 0.31, 0.335, '#7ab8b0'],
        [0.05, 0.40, 0.12, 0.76, 0.31, 0.335, '#7ab8b0'],
        [0.44, 0.79, 0.12, 0.76, 0.31, 0.335, '#7ab8b0'],
        [-0.47, -0.42, 0.58, 0.68, 0.335, 0.36, '#edb95e'],
        [-0.08, -0.03, 0.58, 0.68, 0.335, 0.36, '#edb95e'],
        [0.03, 0.08, 0.58, 0.68, 0.335, 0.36, '#edb95e'],
        [0.42, 0.47, 0.58, 0.68, 0.335, 0.36, '#edb95e'],
        [-0.70, -0.18, 0.88, 0.90, -0.20, 0.22, '#4f5b62'],
        [-0.62, -0.44, 0.90, 0.906, -0.10, 0.06, '#3a454b'],
        [-0.38, -0.20, 0.90, 0.906, -0.10, 0.06, '#3a454b'],
        [-0.05, 0.48, 0.88, 0.895, -0.20, 0.18, '#bfe0e8'],
        [-0.01, 0.44, 0.895, 0.90, -0.16, 0.14, '#9ed3df'],
        [0.17, 0.23, 0.88, 1.06, -0.29, -0.23, '#cfd6d8'],
        [0.17, 0.23, 1.02, 1.06, -0.29, -0.11, '#cfd6d8']
      ]
    },
    fridge: {
      name: '冰箱', w: 0.74, d: 0.68,
      boxes: [
        [-0.36, 0.36, 0, 1.86, -0.33, 0.33, '#eef3ef'],
        [-0.34, 0.34, 0, 0.06, 0.33, 0.345, '#d8ddd8'],
        [-0.34, 0.34, 1.20, 1.82, 0.33, 0.355, '#d9ebe7'],
        [-0.34, 0.34, 0.08, 1.14, 0.33, 0.355, '#d9ebe7'],
        [-0.29, -0.23, 1.28, 1.55, 0.355, 0.385, '#edb95e'],
        [-0.29, -0.23, 0.55, 0.98, 0.355, 0.385, '#edb95e']
      ]
    }
  };

  window.FURNI_BASE = { order: FURNI_ORDER, cats: FURNI_CATS, types: FURNI_TYPES };

  var STORE_KEY = 'warmhouse_furniture_repairs_v1';
  var API_BASE = '';
  var REPAIRS_URL = '';

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function num(v, fallback) {
    var n = Number(v);
    return isFinite(n) ? n : fallback;
  }
  function normalizeBoxes(boxes) {
    var out = [];
    if (!Array.isArray(boxes)) return out;
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      if (!Array.isArray(b) || b.length < 7) continue;
      var x0 = num(b[0], NaN), x1 = num(b[1], NaN), y0 = num(b[2], NaN), y1 = num(b[3], NaN), z0 = num(b[4], NaN), z1 = num(b[5], NaN);
      if (isNaN(x0) || isNaN(x1) || isNaN(y0) || isNaN(y1) || isNaN(z0) || isNaN(z1)) continue;
      var color = String(b[6] || '#cccccc');
      if (!/^#[0-9a-fA-F]{6}$/.test(color)) color = '#cccccc';
      var r = function (v) { return Math.round(v * 1000) / 1000; };
      var row = [
        r(Math.min(x0, x1)), r(Math.max(x0, x1)), r(Math.min(y0, y1)), r(Math.max(y0, y1)),
        r(Math.min(z0, z1)), r(Math.max(z0, z1)), color.toLowerCase()
      ];
      // 第 8 位是可选的层级：数字越大越靠上层绘制（和修复台、游戏房间一致）
      var layer = null;
      if (b.length >= 8 && b[7] !== null && b[7] !== '' && isFinite(Number(b[7]))) {
        layer = Math.max(0, Math.min(599, Math.round(Number(b[7]))));
      }
      // 第 9 位是可选的形状：0 方块（默认）、1 圆柱/圆台、2 球、3 圆锥/圆台、4 扇型
      // 第 10 位起是形状参数：圆柱/圆锥 = 顶面大小比例；扇型 = 角度、内圈比例、朝向
      var shape = 0;
      if (b.length >= 9 && b[8] !== null && b[8] !== '' && isFinite(Number(b[8]))) {
        var sv = Math.round(Number(b[8]));
        if (sv >= 1 && sv <= 4) shape = sv;
      }
      if (layer !== null || shape) row.push(layer === null ? 0 : layer);
      if (shape) {
        row.push(shape);
        if (shape === 1 || shape === 3) {
          var topRatio = (shape === 3 ? 0 : 1);
          if (b.length >= 10 && b[9] !== null && b[9] !== '' && isFinite(Number(b[9]))) topRatio = Number(b[9]);
          topRatio = Math.max(shape === 3 ? 0 : 0.02, Math.min(1, topRatio));
          row.push(Math.round(topRatio * 1000) / 1000);
        } else if (shape === 4) {
          var fa = (b.length >= 10 && isFinite(Number(b[9]))) ? Number(b[9]) : 180;
          var fi = (b.length >= 11 && isFinite(Number(b[10]))) ? Number(b[10]) : 0;
          var fo = (b.length >= 12 && isFinite(Number(b[11]))) ? Number(b[11]) : 0;
          fa = Math.max(10, Math.min(340, fa));
          fi = Math.max(0, Math.min(0.9, fi));
          fo = ((Math.round(fo) % 4) + 4) % 4;
          row.push(Math.round(fa * 10) / 10, Math.round(fi * 1000) / 1000, fo);
        }
      }
      out.push(row);
    }
    return out;
  }
  /* 每件家具支持 4 个视角（对应游戏里的 4 个旋转方向）各自一套方块；
   * 兼容旧格式：只有 boxes 时，4 个视角都用同一套。 */
  function normalizeRepairViews(item) {
    if (!item) return null;
    var rawViews = null, legacy = [];
    if (Array.isArray(item)) legacy = normalizeBoxes(item);
    else if (typeof item === 'object') {
      if (Array.isArray(item.views)) rawViews = item.views;
      if (Array.isArray(item.boxes)) legacy = normalizeBoxes(item.boxes);
    }
    var views = [null, null, null, null], any = false;
    if (rawViews) {
      for (var v = 0; v < 4; v++) {
        var nb = normalizeBoxes(rawViews[v]);
        if (nb.length) { views[v] = nb; any = true; }
      }
    }
    if (legacy.length) {
      any = true;
      for (var v2 = 0; v2 < 4; v2++) if (!views[v2]) views[v2] = normalizeBoxes(legacy);
    }
    if (!any) return null;
    var first = null;
    for (var k = 0; k < 4; k++) if (views[k] && views[k].length) { first = views[k]; break; }
    for (var k2 = 0; k2 < 4; k2++) if (!views[k2] || !views[k2].length) views[k2] = normalizeBoxes(first);
    return views;
  }
  function makeRepairItem(item) {
    var views = normalizeRepairViews(item);
    if (!views) return null;
    return {
      boxes: normalizeBoxes(views[0]),
      views: [normalizeBoxes(views[0]), normalizeBoxes(views[1]), normalizeBoxes(views[2]), normalizeBoxes(views[3])],
      savedAt: (item && typeof item === 'object' && item.savedAt) || Date.now()
    };
  }
  function loadRepairs() {
    try {
      var d = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
    } catch (e) { return {}; }
  }
  function saveRepairs(rep) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(rep)); return true; } catch (e) { return false; }
  }

  /* ---------------- 自定义家具（用方块 / 圆柱 / 球拼出来的家具） ---------------- */
  var CUSTOM_STORE_KEY = 'warmhouse_furniture_custom_v1';
  var CUSTOM_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;
  function normalizeCustom(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    var n = 0;
    for (var id in raw) {
      if (!raw.hasOwnProperty(id) || !CUSTOM_ID_RE.test(id)) continue;
      var item = raw[id];
      if (!item || typeof item !== 'object') continue;
      var name = String(item.name || '').trim().slice(0, 20) || '自定义家具';
      var parts = normalizeBoxes(item.parts || item.boxes);
      if (!parts.length) continue;
      out[id] = { name: name, parts: parts };
      if (++n >= 80) break;
    }
    return out;
  }
  function loadCustom() {
    try {
      var d = JSON.parse(localStorage.getItem(CUSTOM_STORE_KEY) || '{}');
      return normalizeCustom(d);
    } catch (e) { return {}; }
  }
  function saveCustom(map) {
    try { localStorage.setItem(CUSTOM_STORE_KEY, JSON.stringify(map || {})); return true; } catch (e) { return false; }
  }
  function getCats() {
    var cats = clone(FURNI_CATS);
    var custom = loadCustom();
    var ids = [];
    for (var id in custom) if (custom.hasOwnProperty(id)) ids.push(id);
    if (ids.length) cats.push({ id: 'custom', name: '自定义', types: ids });
    return cats;
  }
  function getOrder() {
    var order = FURNI_ORDER.slice();
    var custom = loadCustom();
    for (var id in custom) if (custom.hasOwnProperty(id)) order.push(id);
    return order;
  }
  function getTypes() {
    var out = clone(FURNI_TYPES);
    var repairs = loadRepairs();
    for (var t in repairs) {
      if (!repairs.hasOwnProperty(t) || !out[t]) continue;
      var views = normalizeRepairViews(repairs[t]);
      if (!views) continue;
      var baseBoxes = normalizeBoxes(out[t].boxes);
      out[t] = clone(out[t]);
      for (var v = 0; v < 4; v++) if (!views[v] || !views[v].length) views[v] = normalizeBoxes(baseBoxes);
      out[t].views = views;
      out[t].boxes = views[0];
      var hx = 0, hz = 0;
      for (var vv = 0; vv < 4; vv++) {
        for (var i = 0; i < views[vv].length; i++) {
          hx = Math.max(hx, Math.abs(views[vv][i][0]), Math.abs(views[vv][i][1]));
          hz = Math.max(hz, Math.abs(views[vv][i][4]), Math.abs(views[vv][i][5]));
        }
      }
      out[t].w = Math.round(hx * 200) / 100;
      out[t].d = Math.round(hz * 200) / 100;
      out[t].repaired = true;
    }
    // 自定义家具：id 形如 my_xxx，直接作为一个新的家具类型加入
    var custom = loadCustom();
    for (var cid in custom) {
      if (!custom.hasOwnProperty(cid)) continue;
      var cparts = normalizeBoxes(custom[cid] && custom[cid].parts);
      if (!cparts.length) continue;
      var chx = 0, chz = 0;
      for (var ci = 0; ci < cparts.length; ci++) {
        chx = Math.max(chx, Math.abs(cparts[ci][0]), Math.abs(cparts[ci][1]));
        chz = Math.max(chz, Math.abs(cparts[ci][4]), Math.abs(cparts[ci][5]));
      }
      out[cid] = {
        name: String(custom[cid].name || '').trim().slice(0, 20) || '自定义家具',
        w: Math.round(chx * 200) / 100,
        d: Math.round(chz * 200) / 100,
        boxes: cparts,
        custom: true
      };
    }
    return out;
  }
  function setRepair(type, boxes) {
    if (!FURNI_TYPES[type]) return false;
    var nb = normalizeBoxes(boxes);
    if (!nb.length) return false;
    var rep = loadRepairs();
    rep[type] = { boxes: nb, savedAt: Date.now() };
    return saveRepairs(rep);
  }
  function clearRepair(type) {
    var rep = loadRepairs();
    if (rep[type]) { delete rep[type]; saveRepairs(rep); }
  }
  function replaceAll(rep) {
    var clean = {};
    if (rep && typeof rep === 'object') {
      for (var t in rep) {
        if (!rep.hasOwnProperty(t) || !FURNI_TYPES[t]) continue;
        var item = makeRepairItem(rep[t]);
        if (item) clean[t] = item;
      }
    }
    saveRepairs(clean);
    return clean;
  }

  // 可选：接入已部署的家具修复台，让所有玩家同步管理员的修复结果
  // 两种方式（二选一）：
  //   1) 独立后台：setApiBase('https://你的后台域名') → 请求 /api/repairs
  //   2) 纯 GitHub：setRepairsUrl('https://raw.githubusercontent.com/用户名/仓库/main/repairs.json')
  function setApiBase(base) { API_BASE = String(base || '').replace(/\/+$/, ''); }
  function setRepairsUrl(url) { REPAIRS_URL = String(url || '').trim(); }
  function refreshFromServer(callback) {
    var url = API_BASE ? (API_BASE + '/api/repairs') : REPAIRS_URL;
    if (!url || typeof fetch !== 'function') {
      if (callback) callback(false);
      return;
    }
    fetch(url + (url.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('bad status');
      return res.json();
    }).then(function (data) {
      var rep = data && data.repairs ? data.repairs : data;
      if (!rep || typeof rep !== 'object' || Array.isArray(rep)) throw new Error('bad data');
      var clean = {};
      for (var t in rep) {
        if (!rep.hasOwnProperty(t) || !FURNI_TYPES[t]) continue;
        var item = makeRepairItem(rep[t]);
        if (item) clean[t] = item;
      }
      saveRepairs(clean);
      if (data && typeof data === 'object' && data.custom && typeof data.custom === 'object') {
        saveCustom(normalizeCustom(data.custom));
      }
      if (callback) callback(true);
    }).catch(function () {
      if (callback) callback(false);
    });
  }

  window.FurniStore = {
    STORE_KEY: STORE_KEY,
    CUSTOM_STORE_KEY: CUSTOM_STORE_KEY,
    loadRepairs: loadRepairs,
    saveRepairs: saveRepairs,
    loadCustom: loadCustom,
    saveCustom: saveCustom,
    normalizeCustom: normalizeCustom,
    getTypes: getTypes,
    getCats: getCats,
    getOrder: getOrder,
    setRepair: setRepair,
    clearRepair: clearRepair,
    replaceAll: replaceAll,
    normalizeBoxes: normalizeBoxes,
    setApiBase: setApiBase,
    setRepairsUrl: setRepairsUrl,
    refreshFromServer: refreshFromServer,
    base: window.FURNI_BASE
  };
})();
