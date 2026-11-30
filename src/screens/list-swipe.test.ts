import { describe, expect, it } from 'vitest';
import { SWIPE_DISTANCE, listBeside, swipeOf } from './list-swipe';

describe('which swipe a drag was', () => {
  it('is left or right when it went far enough sideways', () => {
    expect(swipeOf(-SWIPE_DISTANCE, 0)).toBe('left');
    expect(swipeOf(SWIPE_DISTANCE, 0)).toBe('right');
    expect(swipeOf(-200, 60)).toBe('left');
  });

  it('is none when it fell short', () => {
    expect(swipeOf(SWIPE_DISTANCE - 1, 0)).toBeNull();
    expect(swipeOf(0, 0)).toBeNull();
  });

  it('is none when it went mostly up or down, however far across', () => {
    expect(swipeOf(-65, -350)).toBeNull();
    expect(swipeOf(120, 100)).toBeNull();
  });
});

describe('the list beside this one', () => {
  const ids = ['a', 'b', 'c'];

  it('is the next on a swipe to the left and the previous on one to the right', () => {
    expect(listBeside(ids, 'b', 'left')).toBe('c');
    expect(listBeside(ids, 'b', 'right')).toBe('a');
  });

  it('goes round at both ends', () => {
    expect(listBeside(ids, 'c', 'left')).toBe('a');
    expect(listBeside(ids, 'a', 'right')).toBe('c');
  });

  it('is none with no other list, or from a list that is not among them (an archived one)', () => {
    expect(listBeside(['a'], 'a', 'left')).toBeNull();
    expect(listBeside(ids, 'z', 'left')).toBeNull();
    expect(listBeside([], 'a', 'right')).toBeNull();
  });
});
