import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import Industry40Page from './Industry40Page';
import { exportExcel } from './industryExports';
let mockQuery = '';
const mockUpdate = jest.fn();
jest.mock('react-router-dom', () => ({ useSearchParams: () => [new URLSearchParams(mockQuery), mockUpdate] }), { virtual: true });
jest.mock('./industryExports', () => ({ exportExcel: jest.fn(), exportPdf: jest.fn() }));
beforeEach(() => { mockQuery = 'app=industry40&page=machines'; jest.clearAllMocks(); });
test('overview shows only machine cards and preserves navigation', () => {
  render(<Industry40Page />);
  expect(screen.queryByText("UI PREVIEW")).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Factory summary" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /MC \/ 001/ }));
  expect(mockUpdate.mock.calls[0][0].get('machine')).toBe('machine-1');
  expect(mockUpdate.mock.calls[0][0].get('app')).toBe('industry40');
});
test('unconnected machine does not invent readings or allow empty exports', () => {
  mockQuery += '&machine=machine-1';
  render(<Industry40Page />);
  expect(screen.getByRole('button', { name: /Excel/ })).toBeDisabled();
  expect(exportExcel).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2020-01-01' } });
  fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2020-01-01' } });
  expect(screen.getByText('No samples for this range')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Excel/ })).toBeDisabled();
});
