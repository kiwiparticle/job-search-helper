import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';
import { ToastProvider } from '../toast';
import { RecoveryProgress } from './RecoveryProgress';
afterEach(()=>vi.unstubAllGlobals());
let client:QueryClient;
const wrap=()=>render(<QueryClientProvider client={client=new QueryClient({defaultOptions:{queries:{retry:false}}})}><ToastProvider><MemoryRouter><RecoveryProgress /></MemoryRouter></ToastProvider></QueryClientProvider>);
const progress={phase:'reviewing',total:100,checked:30,inProgress:10,left:60,recovered:4,sessionRecovered:2,rejected:26,blocked:3,ready:1,batch:4,updatedAt:'2026-12-10T16:00:00Z'};
test('recovery shows actual counts and keeps start disabled while a batch runs',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>new Response(JSON.stringify(url==='/api/recovery'?{progress}:{runs:[]}))));
 wrap();
 expect(await screen.findByText('30 / 100')).toBeInTheDocument();
 expect(screen.getByRole('progressbar',{name:'Recovery progress'})).toHaveAttribute('aria-valuenow','30');
 expect(screen.getByText('10 in progress · 60 left')).toBeInTheDocument();
 expect(screen.getByText(/2 recovered this run/)).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Recovery running…'})).toBeDisabled();
});
test('paused recovery offers continuation and keeps unresolved work visible',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>new Response(JSON.stringify(url==='/api/recovery'?{progress:{...progress,phase:'paused',inProgress:0,left:70,message:'Batch limit reached; continue to resume'}}:{runs:[]}))));
 wrap();
 expect(await screen.findByRole('button',{name:'Continue recovery'})).toBeEnabled();
 expect(screen.getByText('0 in progress · 70 left')).toBeInTheDocument();
 expect(screen.getByText('Batch limit reached; continue to resume')).toBeInTheDocument();
});
test('failed progress requests never look like a completed cleanup',async()=>{
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>new Response(url==='/api/recovery'?'{}':'{"runs":[]}',{status:url==='/api/recovery'?502:200})));
 wrap();
 expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load recovery progress");
});
test('with no recovery under way nothing shows: starting one lives on Searches',async()=>{
 const fetch=vi.fn(async(url:string)=>new Response(JSON.stringify(url==='/api/recovery'?{}:{runs:[]})));
 vi.stubGlobal('fetch',fetch);
 const {container}=wrap();
 await vi.waitFor(()=>expect(fetch.mock.calls.some((c)=>c[0]==='/api/recovery')).toBe(true));
 await vi.waitFor(()=>expect(client.isFetching()).toBe(0));
 expect(container).toBeEmptyDOMElement();
});
